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
        tracing::debug!(target: "lcu.http", %method, %uri, status = response.status().as_u16(), duration_ms = started.elapsed().as_millis(), "LCU 请求完成");
        let bytes = response.bytes().await?;
        Ok(serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }
}
