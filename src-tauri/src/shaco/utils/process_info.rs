use crate::shaco::error::ProcessInfoError;
use base64::{engine::general_purpose, Engine};
use sysinfo::{PidExt, ProcessExt, ProcessRefreshKind, RefreshKind, System, SystemExt};

#[cfg(target_os = "windows")]
const TARGET_PROCESS: &str = "LeagueClientUx.exe";
// #[cfg(target_os = "linux")]
// const TARGET_PROCESS: &str = "LeagueClientUx.";
// #[cfg(target_os = "macos")]
// const TARGET_PROCESS: &str = "LeagueClientUx";

#[derive(Clone)]
pub struct AuthResponse {
    pub pid: u32,
    pub token: String,
    pub port: String,
    pub region: String, // 即 rso_platform_id
}

pub(crate) fn get_auth_info() -> Result<AuthResponse, ProcessInfoError> {
    let sys =
        System::new_with_specifics(RefreshKind::new().with_processes(ProcessRefreshKind::new()));
    sys.processes()
        .values()
        .filter(|p| p.name() == TARGET_PROCESS)
        .filter_map(|p| {
            let arg = |prefix: &str| {
                p.cmd()
                    .iter()
                    .find_map(|a| a.strip_prefix(prefix))
                    .filter(|s| !s.is_empty())
            };
            let port = arg("--app-port=")?.parse::<u16>().ok()?;
            let token = arg("--remoting-auth-token=")?;
            Some((
                p.start_time(),
                AuthResponse {
                    pid: p.pid().as_u32(),
                    port: port.to_string(),
                    token: general_purpose::STANDARD.encode(format!("riot:{token}")),
                    region: arg("--rso_platform_id=")?.to_owned(),
                },
            ))
        })
        .max_by_key(|(start, info)| (*start, info.pid))
        .map(|(_, info)| info)
        .ok_or(ProcessInfoError::ProcessNotAvailable)
}
