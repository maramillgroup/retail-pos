//! Маршруты `/api/v1/sales/promos`.

use axum::Json;
use axum::extract::{Path, State};
use contracts::Permission;
use contracts::promos::{PromoFinish, PromoInput, PromoPreview, PromoPrice, PromoPricesInput, PromoRow, PromoView};
use platform::{Access, AppResult, AppState, Ctx, Routes};
use uuid::Uuid;

use super::services as s;

const MANAGE: Access = Access::Permission(Permission::SalesPromosManage);

pub fn add(r: Routes) -> Routes {
    r.get("/promos", MANAGE, list)
        .post("/promos", MANAGE, create)
        .post("/promos/preview", MANAGE, preview)
        .get("/promos/{id}", MANAGE, view)
        .post("/promos/{id}", MANAGE, update)
        .post("/promos/{id}/finish", MANAGE, finish)
        // Этикетки печатает и смотрит карточку товара любой, кто видит товары.
        .post(
            "/promo-prices",
            Access::Permission(Permission::StockProductsView),
            prices,
        )
}

async fn list(State(st): State<AppState>, ctx: Ctx) -> AppResult<Json<Vec<PromoRow>>> {
    Ok(Json(s::list(&st.db, &ctx).await?))
}

async fn view(State(st): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<Json<PromoView>> {
    Ok(Json(s::view(&st.db, &ctx, id).await?))
}

async fn create(State(st): State<AppState>, ctx: Ctx, Json(b): Json<PromoInput>) -> AppResult<Json<PromoView>> {
    Ok(Json(s::create(&st.db, &ctx, &b).await?))
}

async fn preview(State(st): State<AppState>, ctx: Ctx, Json(b): Json<PromoInput>) -> AppResult<Json<PromoPreview>> {
    Ok(Json(s::preview(&st.db, &ctx, &b).await?))
}

async fn update(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<PromoInput>,
) -> AppResult<Json<PromoView>> {
    Ok(Json(s::update(&st.db, &ctx, id, &b).await?))
}

async fn finish(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<PromoFinish>,
) -> AppResult<Json<PromoView>> {
    Ok(Json(s::finish(&st.db, &ctx, id, &b).await?))
}

async fn prices(
    State(st): State<AppState>,
    ctx: Ctx,
    Json(b): Json<PromoPricesInput>,
) -> AppResult<Json<Vec<PromoPrice>>> {
    Ok(Json(s::prices(&st.db, &ctx, &b.products).await?))
}
