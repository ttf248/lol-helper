use super::listener;
use crate::shaco::{
    rest::RESTClient,
    utils::process_info::{get_auth_info, AuthResponse},
};
use serde::Serialize;
use std::{
    collections::hash_map::DefaultHasher,
    hash::{Hash, Hasher},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter};
use tokio::sync::{watch, Mutex, RwLock};

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LcuConnectionPhase {
    Disconnected,
    Connecting,
    Connected,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LcuConnectionSnapshot {
    pub phase: LcuConnectionPhase,
    pub generation: u64,
    pub pid: Option<u32>,
    pub port: Option<String>,
    pub region: Option<String>,
    pub reason: String,
    pub updated_at: i64,
}

struct LcuSession {
    auth: AuthResponse,
    token_digest: u64,
    client: Arc<RESTClient>,
}

struct Connection {
    snapshot: LcuConnectionSnapshot,
    session: Option<LcuSession>,
}

pub struct LcuConnectionManager {
    current: RwLock<Connection>,
    refresh_lock: Mutex<Option<Instant>>,
    changed: watch::Sender<u64>,
    supervisor_started: AtomicBool,
    keyboard_started: AtomicBool,
}

impl LcuConnectionManager {
    pub fn new() -> Self {
        Self {
            current: RwLock::new(Connection {
                snapshot: LcuConnectionSnapshot {
                    phase: LcuConnectionPhase::Disconnected,
                    generation: 0,
                    pid: None,
                    port: None,
                    region: None,
                    reason: "startup".into(),
                    updated_at: chrono::Utc::now().timestamp_millis(),
                },
                session: None,
            }),
            refresh_lock: Mutex::new(None),
            changed: watch::channel(0).0,
            supervisor_started: AtomicBool::new(false),
            keyboard_started: AtomicBool::new(false),
        }
    }

    pub async fn snapshot(&self) -> LcuConnectionSnapshot {
        self.current.read().await.snapshot.clone()
    }
    pub async fn current_session(&self) -> Option<(u64, Arc<RESTClient>)> {
        let state = self.current.read().await;
        state
            .session
            .as_ref()
            .map(|s| (state.snapshot.generation, s.client.clone()))
    }
    pub fn try_mark_keyboard_started(&self) -> bool {
        !self.keyboard_started.swap(true, Ordering::SeqCst)
    }

    async fn probe<F>(
        &self,
        failed: u64,
        scan: F,
        publish: impl Fn(&LcuConnectionSnapshot),
    ) -> LcuConnectionSnapshot
    where
        F: FnOnce() -> Option<AuthResponse> + Send + 'static,
    {
        let mut last = self.refresh_lock.lock().await;
        let before = self.snapshot().await;
        if before.generation != failed
            || last.is_some_and(|t| t.elapsed() < Duration::from_millis(500))
        {
            return before;
        }
        let auth = tokio::task::spawn_blocking(scan).await.ok().flatten();
        *last = Some(Instant::now());
        let mut state = self.current.write().await;
        if let Some(auth) = auth {
            let mut hash = DefaultHasher::new();
            auth.token.hash(&mut hash);
            let digest = hash.finish();
            if state.session.as_ref().is_some_and(|s| {
                s.auth.pid == auth.pid
                    && s.auth.port == auth.port
                    && s.auth.region == auth.region
                    && s.token_digest == digest
            }) {
                return state.snapshot.clone();
            }
            state.snapshot.phase = LcuConnectionPhase::Connecting;
            state.snapshot.updated_at = chrono::Utc::now().timestamp_millis();
            publish(&state.snapshot);
            state.snapshot.generation += 1;
            state.snapshot.pid = Some(auth.pid);
            state.snapshot.port = Some(auth.port.clone());
            state.snapshot.region = Some(auth.region.clone());
            state.snapshot.reason = if state.snapshot.generation == 1 {
                "connected"
            } else {
                "reconnected"
            }
            .into();
            state.snapshot.phase = LcuConnectionPhase::Connected;
            let client = Arc::new(RESTClient::new(auth.token.clone(), auth.port.clone()));
            state.session = Some(LcuSession {
                client,
                auth,
                token_digest: digest,
            });
        } else if state.session.take().is_some() {
            state.snapshot.phase = LcuConnectionPhase::Disconnected;
            state.snapshot.reason = "clientExited".into();
            state.snapshot.port = None;
            state.snapshot.pid = None;
            state.snapshot.region = None;
        } else {
            return state.snapshot.clone();
        }
        state.snapshot.updated_at = chrono::Utc::now().timestamp_millis();
        self.changed.send_replace(state.snapshot.generation);
        publish(&state.snapshot);
        state.snapshot.clone()
    }

    pub async fn refresh_if_stale(&self, app: &AppHandle, failed: u64) -> LcuConnectionSnapshot {
        self.probe(
            failed,
            || get_auth_info().ok(),
            |snapshot| {
                let _ = app.emit("lcu_connection_changed", snapshot);
            },
        )
        .await
    }

    pub fn ensure_supervisor_running(self: &Arc<Self>, app: AppHandle) {
        if self.supervisor_started.swap(true, Ordering::SeqCst) {
            return;
        }
        let manager = self.clone();
        tauri::async_runtime::spawn(async move {
            let mut attempt = 0usize;
            loop {
                let generation = manager.snapshot().await.generation;
                let snapshot = manager.refresh_if_stale(&app, generation).await;
                let mut changed = manager.changed.subscribe();
                let auth = manager
                    .current
                    .read()
                    .await
                    .session
                    .as_ref()
                    .map(|s| s.auth.clone());
                if let Some(auth) = auth {
                    attempt = 0;
                    tokio::select! {
                        _ = changed.changed() => continue,
                        _ = listener::run_one_session(&app, &auth) => {}
                    }
                    manager.refresh_if_stale(&app, snapshot.generation).await;
                }
                let delay = [2, 3, 5][attempt.min(2)];
                tokio::select! {
                    _ = changed.changed() => {},
                    _ = tokio::time::sleep(Duration::from_secs(delay)) => {}
                }
                attempt = attempt.saturating_add(1);
            }
        });
    }
}

#[derive(Debug, Serialize)]
pub struct LcuCommandError {
    pub code: &'static str,
    pub status: Option<u16>,
    pub message: String,
    pub retriable: bool,
}
impl LcuCommandError {
    pub fn offline() -> Self {
        Self {
            code: "CLIENT_OFFLINE",
            status: None,
            message: "客户端离线".into(),
            retriable: true,
        }
    }
}
impl From<reqwest::Error> for LcuCommandError {
    fn from(error: reqwest::Error) -> Self {
        let status = error.status().map(|s| s.as_u16());
        let code = if status == Some(401) {
            "AUTH_EXPIRED"
        } else if status.is_some() {
            "HTTP_ERROR"
        } else if error.is_timeout() {
            "TIMEOUT"
        } else {
            "NETWORK"
        };
        Self {
            code,
            message: error.without_url().to_string(),
            status,
            retriable: status.is_none() || status == Some(401),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn auth(port: u16, token: &str) -> AuthResponse {
        AuthResponse {
            pid: 1,
            token: token.into(),
            port: port.to_string(),
            region: "test".into(),
        }
    }

    #[tokio::test]
    async fn generation_increments_on_port_or_token_change() {
        let m = LcuConnectionManager::new();
        for (expected, (port, token)) in [(1, "x"), (2, "x"), (2, "y")].into_iter().enumerate() {
            *m.refresh_lock.lock().await = None;
            let snapshot = m
                .probe(expected as u64, move || Some(auth(port, token)), |_| {})
                .await;
            assert_eq!(snapshot.generation, expected as u64 + 1);
        }
    }
    #[tokio::test]
    async fn disconnect_keeps_watchers_and_accepts_a_later_login() {
        let manager = LcuConnectionManager::new();
        let mut changes = manager.changed.subscribe();
        manager.probe(0, || Some(auth(1, "first")), |_| {}).await;
        changes.changed().await.unwrap();
        *manager.refresh_lock.lock().await = None;
        let offline = manager.probe(1, || None, |_| {}).await;
        assert_eq!(offline.phase, LcuConnectionPhase::Disconnected);
        assert!(manager.current_session().await.is_none());
        changes.changed().await.unwrap();
        // Repeated empty probes leave recovery available to the next client.
        for _ in 0..50 {
            *manager.refresh_lock.lock().await = None;
            manager.probe(1, || None, |_| {}).await;
        }
        *manager.refresh_lock.lock().await = None;
        let next = manager
            .probe(1, || Some(auth(2, "replacement")), |_| {})
            .await;
        assert_eq!(next.generation, 2);
        assert_eq!(next.port.as_deref(), Some("2"));
        assert_eq!(next.phase, LcuConnectionPhase::Connected);
        changes.changed().await.unwrap();
        assert!(!serde_json::to_string(&next)
            .unwrap()
            .contains("replacement"));
    }
    #[tokio::test]
    async fn concurrent_refresh_is_single_flight() {
        let m = LcuConnectionManager::new();
        let count = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        futures_util::future::join_all((0..10).map(|_| {
            let count = count.clone();
            m.probe(
                0,
                move || {
                    count.fetch_add(1, Ordering::SeqCst);
                    Some(auth(1, "x"))
                },
                |_| {},
            )
        }))
        .await;
        assert_eq!(count.load(Ordering::SeqCst), 1);
    }
    #[test]
    fn keyboard_hook_initialized_at_most_once() {
        let m = LcuConnectionManager::new();
        assert!(m.try_mark_keyboard_started());
        assert!(!m.try_mark_keyboard_started());
    }
}
