use once_cell::sync::Lazy;
use percent_encoding::percent_decode_str;
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
    time::{Duration, Instant},
};
use tauri::http::Response;
use tokio::sync::{Mutex, Semaphore};

const MAX_BYTES: u64 = 256 * 1024 * 1024;
const PLACEHOLDER: &[u8] = br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="8" fill="#334155"/><path d="m10 49 16-21 10 13 7-9 11 17" fill="#94a3b8"/></svg>"##;
static HTTP: Lazy<reqwest::Client> = Lazy::new(|| {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(4))
        .build()
        .expect("asset HTTP client")
});
// A stripe serializes duplicate misses and remembers its last failed resource.
type Flight = Mutex<Option<(String, Instant)>>;
static FLIGHTS: Lazy<Vec<Flight>> = Lazy::new(|| (0..32).map(|_| Mutex::new(None)).collect());
static DOWNLOADS: Semaphore = Semaphore::const_new(3);
static DISK_BYTES: std::sync::Mutex<Option<u64>> = std::sync::Mutex::new(None);
static CACHE_EPOCH: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
use std::sync::atomic::Ordering;

static FAILURES: Mutex<(u32, Option<Instant>)> = Mutex::const_new((0, None));

fn root() -> Option<PathBuf> {
    Some(PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join("local-test-lab/asset-cache"))
}

fn source(category: &str, key: &str) -> Option<(String, String)> {
    if category == "ability" {
        let url = reqwest::Url::parse(key).ok()?;
        if !key.starts_with("https://game.gtimg.cn/") || url.host_str() != Some("game.gtimg.cn") {
            return None;
        }
        return Some((
            format!("{:x}", Sha256::digest(key.as_bytes())),
            url.to_string(),
        ));
    }
    if key.is_empty()
        || key.len() > 160
        || key.contains("..")
        || !key.ends_with(".png")
        || !key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
    {
        return None;
    }
    let base = match category {
        "champion" if key.trim_end_matches(".png").parse::<u32>().is_ok() => "https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/v1/champion-icons",
        "champion" => "https://game.gtimg.cn/images/lol/act/img/champion",
        "item" => "https://game.gtimg.cn/images/lol/act/img/item",
        "spell" => "https://game.gtimg.cn/images/lol/act/img/spell",
        "jade-spell" => "https://game.gtimg.cn/images/lol/act/img/jade/summonerspells",
        "usericon" => "https://wegame.gtimg.com/g.26-r.c2d3c/helper/lol/assis/images/resources/usericon",
        _ => return None,
    };
    Some((format!("{category}-{key}"), format!("{base}/{key}")))
}

fn inventory(dir: &Path) -> Vec<(PathBuf, u64, std::time::SystemTime)> {
    fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let meta = entry.metadata().ok()?;
            meta.is_file().then(|| {
                (
                    entry.path(),
                    meta.len(),
                    meta.modified().unwrap_or(std::time::UNIX_EPOCH),
                )
            })
        })
        .collect()
}

async fn fetch(url: &str) -> Option<Vec<u8>> {
    let mut response = HTTP.get(url).send().await.ok()?.error_for_status().ok()?;
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if bytes.len() + chunk.len() > 8 * 1024 * 1024 {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    mime(&bytes)?;
    Some(bytes)
}

fn mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(&[255, 216, 255]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        Some("image/webp")
    } else {
        None
    }
}

async fn read_image(file: &Path) -> Option<Vec<u8>> {
    let bytes = tokio::fs::read(file).await.ok()?;
    mime(&bytes)?;
    Some(bytes)
}

async fn resolve(dir: &Path, path: &str, online: bool) -> Option<Vec<u8>> {
    let epoch = CACHE_EPOCH.load(Ordering::Acquire);
    let (category, key) = path.trim_start_matches('/').split_once('/')?;
    let decoded = percent_decode_str(key).decode_utf8().ok()?;
    let (name, url) = source(category, &decoded)?;
    let file = dir.join(&name);
    let cached = read_image(&file).await;
    if cached.is_some() || !online {
        return cached;
    }

    let slot = usize::from(Sha256::digest(name.as_bytes())[0]) % FLIGHTS.len();
    let mut flight = FLIGHTS[slot].lock().await;
    if let Some(bytes) = read_image(&file).await {
        return Some(bytes);
    }
    if flight
        .as_ref()
        .is_some_and(|(key, time)| key == &name && time.elapsed() < Duration::from_secs(60))
    {
        return None;
    }
    let _permit = DOWNLOADS.acquire().await.ok()?;
    if FAILURES
        .lock()
        .await
        .1
        .is_some_and(|until| until > Instant::now())
    {
        return None;
    }
    let bytes = match fetch(&url).await {
        Some(data) => {
            *FAILURES.lock().await = (0, None);
            data
        }
        None => {
            *flight = Some((name, Instant::now()));
            let mut failures = FAILURES.lock().await;
            failures.0 += 1;
            if failures.0 >= 3 {
                *failures = (0, Some(Instant::now() + Duration::from_secs(60)));
            }
            return None;
        }
    };
    let dir = dir.to_owned();
    tokio::task::spawn_blocking(move || {
        let mut total = DISK_BYTES.lock().unwrap_or_else(|err| err.into_inner());
        if epoch == CACHE_EPOCH.load(Ordering::Acquire)
            && persist_image(&dir, &file, &bytes, &mut total).is_err()
        {
            *total = None;
        }
        bytes
    })
    .await
    .ok()
}

fn persist_image(
    dir: &Path,
    file: &Path,
    bytes: &[u8],
    total: &mut Option<u64>,
) -> std::io::Result<()> {
    fs::create_dir_all(dir)?;
    let used = total.get_or_insert_with(|| inventory(dir).iter().map(|entry| entry.1).sum());
    let replaced = fs::metadata(file).map(|meta| meta.len()).unwrap_or(0);
    let mut projected = used.saturating_sub(replaced) + bytes.len() as u64;
    if projected > MAX_BYTES {
        let mut entries = inventory(dir);
        projected = entries
            .iter()
            .map(|entry| entry.1)
            .sum::<u64>()
            .saturating_sub(replaced)
            + bytes.len() as u64;
        entries.sort_by_key(|entry| entry.2);
        for (old, size, _) in entries {
            if projected <= MAX_BYTES {
                break;
            }
            if old != file && fs::remove_file(old).is_ok() {
                projected -= size;
            }
        }
    }
    if projected > MAX_BYTES {
        *total = None;
        return Ok(());
    }
    let tmp = file.with_extension(format!("tmp.{}", std::process::id()));
    let result = fs::write(&tmp, bytes).and_then(|()| fs::rename(&tmp, file));
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result?;
    *total = Some(projected);
    Ok(())
}

pub async fn response(path: &str, online: bool) -> Response<Vec<u8>> {
    let bytes = match root() {
        Some(dir) => resolve(&dir, path, online).await,
        None => None,
    };
    let (kind, cache) = bytes
        .as_ref()
        .and_then(|b| mime(b))
        .map(|m| (m, "public, max-age=31536000"))
        .unwrap_or(("image/svg+xml", "no-store"));
    Response::builder()
        .header("Content-Type", kind)
        .header("Cache-Control", cache)
        .body(bytes.unwrap_or_else(|| PLACEHOLDER.to_vec()))
        .unwrap()
}
#[tauri::command]
pub async fn asset_cache_size() -> u64 {
    tokio::task::spawn_blocking(|| {
        let mut total = DISK_BYTES.lock().unwrap_or_else(|err| err.into_inner());
        *total.get_or_insert_with(|| {
            root()
                .map(|dir| inventory(&dir).iter().map(|f| f.1).sum())
                .unwrap_or(0)
        })
    })
    .await
    .unwrap_or_default()
}
#[tauri::command]
pub async fn clear_asset_cache() -> Result<(), String> {
    tokio::task::spawn_blocking(|| {
        let mut total = DISK_BYTES.lock().unwrap_or_else(|err| err.into_inner());
        CACHE_EPOCH.fetch_add(1, Ordering::AcqRel);
        *total = None;
        if let Some(dir) = root() {
            for (file, _, _) in inventory(&dir) {
                fs::remove_file(file).map_err(|e| e.to_string())?;
            }
        }
        *total = Some(0);
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn offline_reads_disk_and_returns_placeholder_on_miss() {
        let dir = std::env::temp_dir().join(format!(
            "frank-image-test-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_micros()
        ));
        fs::create_dir(&dir).unwrap();
        let file = dir.join("item-1.png");
        let header = [137, 80, 78, 71, 13, 10, 26, 10];
        fs::write(&file, header).unwrap();
        assert_eq!(
            resolve(&dir, "/item/1.png", false).await.as_deref(),
            Some(header.as_slice())
        );
        assert!(resolve(&dir, "/item/2.png", false).await.is_none());
        assert_eq!(
            response("/invalid/..", false).await.headers()["Content-Type"],
            "image/svg+xml"
        );
        fs::remove_file(file).unwrap();
        fs::remove_dir(dir).unwrap();
    }
    #[test]
    fn disk_inventory_counts_existing_files_and_replacements() {
        let dir = std::env::temp_dir().join(format!("frank-inventory-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let first = dir.join("first.png");
        let second = dir.join("second.png");
        fs::write(&first, [0; 8]).unwrap();
        let mut total = None;
        persist_image(&dir, &second, &[0; 12], &mut total).unwrap();
        assert_eq!(total, Some(20));
        persist_image(&dir, &first, &[0; 4], &mut total).unwrap();
        assert_eq!(total, Some(16));
        assert_eq!(inventory(&dir).len(), 2);
        fs::remove_file(first).unwrap();
        fs::remove_file(second).unwrap();
        fs::remove_dir(dir).unwrap();
    }
    #[test]
    #[ignore = "manual filesystem benchmark"]
    fn large_directory_write_cost() {
        let dir = std::env::temp_dir().join(format!(
            "frank-image-bench-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_micros()
        ));
        fs::create_dir(&dir).unwrap();
        for i in 0..2000 {
            fs::write(dir.join(i.to_string()), [0; 128]).unwrap();
        }
        let file = dir.join("updated.png");
        for rescan in [true, false] {
            let mut total = None;
            let start = Instant::now();
            for _ in 0..20 {
                if rescan {
                    total = None;
                }
                persist_image(&dir, &file, &[0; 128], &mut total).unwrap();
            }
            assert_eq!(total, Some(2001 * 128));
            println!(
                "files=2000 writes=20 rescan={rescan} elapsed_ms={}",
                start.elapsed().as_millis()
            );
        }
        for entry in fs::read_dir(&dir).unwrap() {
            fs::remove_file(entry.unwrap().path()).unwrap();
        }
        fs::remove_dir(dir).unwrap();
    }
    #[test]
    fn recognizes_png_header() {
        assert_eq!(mime(&[137, 80, 78, 71, 13, 10, 26, 10]), Some("image/png"));
        assert_eq!(mime(b"<html>"), None);
    }
    #[test]
    fn rejects_path_traversal_keys() {
        for key in ["../x.png", "a/b.png", "a\\\\b.png", ".."] {
            assert!(source("item", key).is_none());
        }
        assert!(source("ability", "https://game.gtimg.cn.example.org/x").is_none());
        assert!(source("champion", "Ashe.png").is_some());
    }
}
