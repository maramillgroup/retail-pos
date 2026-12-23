//! Маршрут `/api/v1/search`. Право проверяется у каждой группы результатов — в сервисе.

use axum::Json;
use axum::extract::{Query, State};
use contracts::search::SearchResult;
use platform::{Access, AppResult, AppState, Ctx, Routes};
use serde::Deserialize;

pub fn routes() -> Routes {
    Routes::new().get("/", Access::Session, search)
}

#[derive(Deserialize)]
struct SearchQuery {
    q: String,
}

async fn search(State(st): State<AppState>, ctx: Ctx, Query(q): Query<SearchQuery>) -> AppResult<Json<SearchResult>> {
    Ok(Json(crate::services::search(&st.db, &ctx, &q.q).await?))
}
