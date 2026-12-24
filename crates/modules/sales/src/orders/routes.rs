//! Маршруты `/api/v1/sales/orders`.

use axum::Json;
use axum::extract::{Path, Query, State};
use contracts::Permission;
use contracts::orders::{
    OrderCancelInput, OrderInput, OrderPaidInput, OrderPick, OrderQuery, OrderQuote, OrderQuoteInput, OrderRow,
    OrderStatusInput, OrderView,
};
use platform::{Access, AppResult, AppState, Ctx, Routes};
use uuid::Uuid;

use super::services as s;

const ORDERS: Access = Access::Permission(Permission::SalesOrdersManage);

pub(crate) fn routes(r: Routes) -> Routes {
    r.get("/orders", ORDERS, list)
        .post("/orders", ORDERS, create)
        .post("/orders/quote", ORDERS, quote)
        .get("/orders/{id}", ORDERS, view)
        .post("/orders/{id}", ORDERS, update)
        .post("/orders/{id}/status", ORDERS, set_status)
        .post("/orders/{id}/pick", ORDERS, pick)
        .post("/orders/{id}/paid", ORDERS, set_paid)
        .post("/orders/{id}/cancel", ORDERS, cancel)
}

async fn list(State(st): State<AppState>, ctx: Ctx, Query(q): Query<OrderQuery>) -> AppResult<Json<Vec<OrderRow>>> {
    Ok(Json(s::list(&st.db, &ctx, &q).await?))
}

async fn create(State(st): State<AppState>, ctx: Ctx, Json(b): Json<OrderInput>) -> AppResult<Json<OrderView>> {
    Ok(Json(s::create(&st.db, &ctx, &b).await?))
}

async fn quote(State(st): State<AppState>, ctx: Ctx, Json(b): Json<OrderQuoteInput>) -> AppResult<Json<OrderQuote>> {
    Ok(Json(s::quote(&st.db, &ctx, &b).await?))
}

async fn view(State(st): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<Json<OrderView>> {
    Ok(Json(s::view(&st.db, &ctx, id).await?))
}

async fn update(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<OrderInput>,
) -> AppResult<Json<OrderView>> {
    Ok(Json(s::update(&st.db, &ctx, id, &b).await?))
}

async fn set_status(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<OrderStatusInput>,
) -> AppResult<Json<OrderView>> {
    Ok(Json(s::set_status(&st.db, &ctx, id, &b).await?))
}

async fn pick(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<OrderPick>,
) -> AppResult<Json<OrderView>> {
    Ok(Json(s::pick(&st.db, &ctx, id, &b).await?))
}

async fn set_paid(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<OrderPaidInput>,
) -> AppResult<Json<OrderView>> {
    Ok(Json(s::set_paid(&st.db, &ctx, id, &b).await?))
}

async fn cancel(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<OrderCancelInput>,
) -> AppResult<Json<OrderView>> {
    Ok(Json(s::cancel(&st.db, &ctx, id, &b).await?))
}
