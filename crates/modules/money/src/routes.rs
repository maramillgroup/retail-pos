//! Маршруты `/api/v1/money` (ТЗ §9.5). Каждый маршрут объявляет право; PIN-подтверждение — в сервисах.

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use contracts::Permission;
use contracts::money::{
    ExpenseCategory, ExpenseCategoryHide, ExpenseCategoryInput, ExpenseDelete, ExpenseInput, ExpenseList, ExpenseQuery,
    ExpenseReceipt, ExpenseView, MonthClose, MonthReopen, PlanMonth, ProfitQuery, ProfitReport,
};
use platform::{Access, AppResult, AppState, Ctx, Routes};
use uuid::Uuid;

use crate::services::{expenses as e, profit as p};

const EXPENSES: Access = Access::Permission(Permission::MoneyExpensesManage);
const PROFIT: Access = Access::Permission(Permission::MoneyProfitView);
const CLOSE: Access = Access::Permission(Permission::MoneyMonthClose);

pub fn routes() -> Routes {
    Routes::new()
        .get("/expenses", EXPENSES, list)
        .post("/expenses", EXPENSES, create)
        .get("/expenses/receipts", EXPENSES, receipts)
        .get("/expenses/{id}", EXPENSES, view)
        .post("/expenses/{id}", EXPENSES, update)
        .post("/expenses/{id}/delete", EXPENSES, delete)
        .post("/expense-plans/skip", EXPENSES, skip)
        .post("/expense-plans/{id}/stop", EXPENSES, stop)
        .post("/expense-categories", EXPENSES, add_category)
        .post("/expense-categories/{id}", EXPENSES, hide_category)
        .get("/profit", PROFIT, profit)
        .post("/months/{month}/close", CLOSE, close)
        .post("/months/{month}/reopen", CLOSE, reopen)
}

async fn list(State(st): State<AppState>, ctx: Ctx, Query(q): Query<ExpenseQuery>) -> AppResult<Json<ExpenseList>> {
    Ok(Json(e::list(&st.db, &ctx, &q).await?))
}

async fn receipts(State(st): State<AppState>, ctx: Ctx) -> AppResult<Json<Vec<ExpenseReceipt>>> {
    Ok(Json(e::receipts(&st.db, &ctx).await?))
}

async fn view(State(st): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<Json<ExpenseView>> {
    Ok(Json(e::view(&st.db, &ctx, id).await?))
}

async fn create(State(st): State<AppState>, ctx: Ctx, Json(b): Json<ExpenseInput>) -> AppResult<Json<ExpenseView>> {
    Ok(Json(e::create(&st.db, &ctx, &b).await?))
}

async fn update(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<ExpenseInput>,
) -> AppResult<Json<ExpenseView>> {
    Ok(Json(e::update(&st.db, &ctx, id, &b).await?))
}

async fn delete(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<ExpenseDelete>,
) -> AppResult<StatusCode> {
    e::delete(&st.db, &ctx, id, &b).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn skip(State(st): State<AppState>, ctx: Ctx, Json(b): Json<PlanMonth>) -> AppResult<StatusCode> {
    e::skip(&st.db, &ctx, &b).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn stop(State(st): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<StatusCode> {
    e::stop(&st.db, &ctx, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn add_category(
    State(st): State<AppState>,
    ctx: Ctx,
    Json(b): Json<ExpenseCategoryInput>,
) -> AppResult<Json<Vec<ExpenseCategory>>> {
    Ok(Json(e::add_category(&st.db, &ctx, &b.name).await?))
}

async fn hide_category(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<ExpenseCategoryHide>,
) -> AppResult<Json<Vec<ExpenseCategory>>> {
    Ok(Json(e::hide_category(&st.db, &ctx, id, b.hidden).await?))
}

async fn profit(State(st): State<AppState>, ctx: Ctx, Query(q): Query<ProfitQuery>) -> AppResult<Json<ProfitReport>> {
    Ok(Json(p::report(&st.db, &ctx, &q).await?))
}

async fn close(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(month): Path<String>,
    Json(b): Json<MonthClose>,
) -> AppResult<Json<ProfitReport>> {
    Ok(Json(p::close(&st.db, &ctx, &month, &b).await?))
}

async fn reopen(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(month): Path<String>,
    Json(b): Json<MonthReopen>,
) -> AppResult<Json<ProfitReport>> {
    Ok(Json(p::reopen(&st.db, &ctx, &month, &b).await?))
}
