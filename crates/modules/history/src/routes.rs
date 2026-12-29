//! Маршруты `/api/v1/history`. Отдельного права нет: каждый видит свои действия в открытых ему подразделах, действия
//! всех — с правом `staff.history.all`; проверяет это [`crate::services`].

use axum::Json;
use axum::extract::{Path, Query, State};
use contracts::history::{HistoryCard, HistoryList, HistoryQuery};
use platform::{Access, AppResult, AppState, Ctx, Routes};
use uuid::Uuid;

use crate::services as s;

pub fn routes() -> Routes {
    Routes::new()
        .get("/{part}", Access::Session, list)
        .get("/{part}/{id}", Access::Session, card)
}

async fn list(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(part): Path<String>,
    Query(q): Query<HistoryQuery>,
) -> AppResult<Json<HistoryList>> {
    Ok(Json(s::list(&st.db, &ctx, &part, &q).await?))
}

async fn card(
    State(st): State<AppState>,
    ctx: Ctx,
    Path((part, id)): Path<(String, Uuid)>,
) -> AppResult<Json<HistoryCard>> {
    Ok(Json(s::card(&st.db, &ctx, &part, id).await?))
}
