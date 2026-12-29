//! Маршруты `/api/v1/home` и `/api/v1/analytics` (ТЗ §9.2, §9.6). Прибыль и себестоимость — по отдельным правам.

use axum::Json;
use axum::extract::{Query, State};
use contracts::Permission;
use contracts::analytics::{
    AnalyticsQuery, GoodsReport, HomeBlock, HomeQuery, HomeView, OverviewReport, SellersReport, SizesReport,
    StockReport,
};
use platform::{Access, AppResult, AppState, Ctx, Routes};

use crate::services::{home, reports as r};

const VIEW: Access = Access::Permission(Permission::AnalyticsView);

pub fn home_routes() -> Routes {
    const HOME: Access = Access::Permission(Permission::HomeView);
    Routes::new()
        .get("/", HOME, home_view)
        .get("/blocks", HOME, home_blocks)
}

pub fn routes() -> Routes {
    Routes::new()
        .get("/overview", VIEW, overview)
        .get("/goods", VIEW, goods)
        .get("/stock", VIEW, stock)
        .get("/sizes", VIEW, sizes)
        .get("/sellers", VIEW, sellers)
}

async fn home_view(State(st): State<AppState>, ctx: Ctx, Query(q): Query<HomeQuery>) -> AppResult<Json<HomeView>> {
    Ok(Json(home::view(&st.db, &ctx, &q).await?))
}

async fn home_blocks(State(st): State<AppState>, ctx: Ctx) -> AppResult<Json<Vec<HomeBlock>>> {
    Ok(Json(home::blocks(&st.db, &ctx).await?))
}

async fn overview(
    State(st): State<AppState>,
    ctx: Ctx,
    Query(q): Query<AnalyticsQuery>,
) -> AppResult<Json<OverviewReport>> {
    Ok(Json(r::overview(&st.db, &ctx, &q).await?))
}

async fn goods(State(st): State<AppState>, ctx: Ctx, Query(q): Query<AnalyticsQuery>) -> AppResult<Json<GoodsReport>> {
    Ok(Json(r::goods(&st.db, &ctx, &q).await?))
}

async fn stock(State(st): State<AppState>, ctx: Ctx, Query(q): Query<AnalyticsQuery>) -> AppResult<Json<StockReport>> {
    Ok(Json(r::stock(&st.db, &ctx, &q).await?))
}

async fn sizes(State(st): State<AppState>, ctx: Ctx, Query(q): Query<AnalyticsQuery>) -> AppResult<Json<SizesReport>> {
    Ok(Json(r::sizes(&st.db, &ctx, &q).await?))
}

async fn sellers(
    State(st): State<AppState>,
    ctx: Ctx,
    Query(q): Query<AnalyticsQuery>,
) -> AppResult<Json<SellersReport>> {
    Ok(Json(r::sellers(&st.db, &ctx, &q).await?))
}
