use axum::Json;
use contracts::api::Health;
use platform::{Access, Routes};

pub fn routes() -> Routes {
    Routes::new().get("/health", Access::Public, health)
}

async fn health() -> Json<Health> {
    Json(Health {
        status: "ok".into(),
        version: env!("CARGO_PKG_VERSION").into(),
    })
}
