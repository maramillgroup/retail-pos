//! Маршруты `/api/v1/sync` сервера учёта — для зарегистрированного компьютера (токен устройства).

use axum::Json;
use axum::extract::State;
use contracts::sync::{PushInput, PushResult, Snapshot};
use platform::{Access, AppResult, AppState, Ctx, Routes};

use crate::central;

pub fn routes() -> Routes {
    Routes::new()
        .post("/push", Access::Device, push)
        .get("/snapshot", Access::Device, snapshot)
}

async fn push(State(st): State<AppState>, ctx: Ctx, Json(b): Json<PushInput>) -> AppResult<Json<PushResult>> {
    Ok(Json(central::push(&st.db, &ctx, &b).await?))
}

async fn snapshot(State(st): State<AppState>, ctx: Ctx) -> AppResult<Json<Snapshot>> {
    Ok(Json(central::snapshot(&st.db, &ctx).await?))
}
