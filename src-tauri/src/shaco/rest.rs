use crate::shaco::utils::request::build_reqwest_client;
use serde_json::Value;
use std::time::Instant;

pub struct RESTClient {
    port: String,
    http: reqwest::Client,
}

impl RESTClient {
    pub fn new(token: String, port: String) -> Self {
        tracing::info!(target: "lcu.http", %port, token_len = token.len(), "LCU REST 客户端初始化");
        Self {
            port,
            http: build_reqwest_client(Some(token)),
        }
    }

    pub async fn request(
        &self,
        method: reqwest::Method,
        uri: &str,
        body: &str,
    ) -> Result<Value, reqwest::Error> {
        let started = Instant::now();
        let mut request = self.http.request(
            method.clone(),
            format!("https://127.0.0.1:{}{}", self.port, uri),
        );
        if matches!(method, reqwest::Method::PATCH | reqwest::Method::POST) {
            request = request.json(&serde_json::from_str::<Value>(body).unwrap_or(Value::Null));
        }
        let response = request.send().await?.error_for_status()?;
        tracing::debug!(target: "lcu.http", %method, status = response.status().as_u16(), duration_ms = started.elapsed().as_millis(), "LCU 请求完成");
        let bytes = response.bytes().await?;
        Ok(serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }
}

#[cfg(test)]
#[tokio::test]
#[ignore = "requires a signed-in League client"]
async fn live_lcu_history_contract() {
    let auth = crate::shaco::utils::process_info::get_auth_info().expect("LCU unavailable");
    let client = RESTClient::new(auth.token, auth.port);
    let phase = client
        .request(reqwest::Method::GET, "/lol-gameflow/v1/gameflow-phase", "")
        .await
        .expect("read gameflow");
    assert!(phase.is_string());
    let page = client
        .request(
            reqwest::Method::GET,
            "/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=0&endIndex=20",
            "",
        )
        .await
        .expect("read current history");
    let games = page
        .pointer("/games/games")
        .and_then(Value::as_array)
        .expect("missing history array");
    assert!(games.iter().all(|game| game["gameId"].is_number()));
    println!("LCU history rows: {}", games.len());
}
