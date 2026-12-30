//! Маршруты `/api/v1/pos` (ТЗ §9.1). Каждый маршрут объявляет право; PIN-подтверждение — в сервисах.

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use contracts::Permission;
use contracts::pos::{
    ApproveInput, CashFixInput, CashOpInput, CashPayees, CheckInput, CheckSearch, CheckSummary, CheckView,
    CloseShiftInput, DeleteHeldInput, DutyState, FiscalInput, OpenShiftInput, PosState, QuoteInput, QuoteView,
    ReceiptList, ReceiptQuery, RemoveLineInput, ReturnInput, ReturnQuote, ReturnQuoteInput, ShiftDetail, ShiftList,
    ShiftQuery, ShiftReport, StaffInput, StaffPerson, ZInput,
};
use contracts::promos::{PromoSales, PromoSalesView};
use platform::{Access, AppResult, AppState, Ctx, Routes};
use uuid::Uuid;

use crate::services as s;

const SELL: Access = Access::Permission(Permission::PosSell);
const PROMOS: Access = Access::Permission(Permission::SalesPromosManage);
const SHIFT: Access = Access::Permission(Permission::PosShiftOpenClose);

pub fn routes() -> Routes {
    Routes::new()
        .get("/state", SELL, state)
        // «На смене» видят и отмечаются все, право кассы не нужно (ADR-0128).
        .get("/duty", Access::Session, duty)
        .post("/duty", Access::Session, add_duty)
        .post("/duty/{user_id}/end", Access::Session, end_duty)
        .post("/shifts/open", SHIFT, open_shift)
        .get("/shifts/current/report", SHIFT, report)
        .post("/shifts/current/close", SHIFT, close_shift)
        .post("/staff", SELL, add_staff)
        .post("/staff/identify", SELL, identify)
        .post("/staff/{user_id}/end", SELL, end_staff)
        .post("/quote", SELL, quote)
        .post("/approvals", SELL, approve)
        .post("/removed-lines", SELL, remove_line)
        .post("/checks", SELL, create_check)
        .get("/checks", SELL, shift_checks)
        .get("/checks/search", SELL, search)
        .get("/checks/by-code/{code}", SELL, by_code)
        .get("/checks/{id}", SELL, check)
        .post("/shifts/{id}/z", Access::Permission(Permission::MoneyCashView), set_z)
        .get(
            "/shifts/{id}",
            Access::Permission(Permission::MoneyCashView),
            shift_detail,
        )
        .get("/receipts", Access::Permission(Permission::SalesReceiptsView), receipts)
        .get(
            "/receipts/{id}",
            Access::Permission(Permission::SalesReceiptsView),
            receipt,
        )
        .get("/promos", PROMOS, promo_sales)
        .get("/promos/{id}", PROMOS, promo_sales_view)
        .get("/shifts", Access::Permission(Permission::MoneyCashView), shifts)
        .post("/checks/{id}/delete-held", SELL, delete_held)
        .post("/checks/{id}/resume", SELL, resume)
        .post("/checks/{id}/fiscal", SELL, set_fiscal)
        .post("/checks/{id}/printed", SELL, printed)
        .post(
            "/receipts/{id}/printed",
            Access::Permission(Permission::SalesReceiptsView),
            receipt_printed,
        )
        // Возврат, внесение и изъятие оформляет любой, кто продаёт: нет права — подтверждает тот, у кого оно есть
        // (ADR-0081 п. 2; замечание 567). Проверяет `confirm_by_any`.
        .post("/returns/quote", SELL, quote_return)
        .post("/returns", SELL, return_check)
        .post("/cash-ops", SELL, cash_op)
        .post("/cash-fix", SELL, cash_fix)
        .get("/cash-ops/payees", SELL, payees)
}

async fn payees(State(st): State<AppState>, ctx: Ctx) -> AppResult<Json<CashPayees>> {
    Ok(Json(s::payees::list(&st.db, &ctx).await?))
}

async fn state(State(st): State<AppState>, ctx: Ctx) -> AppResult<Json<PosState>> {
    Ok(Json(s::state(&st.db, &ctx).await?))
}

async fn open_shift(State(st): State<AppState>, ctx: Ctx, Json(b): Json<OpenShiftInput>) -> AppResult<Json<PosState>> {
    Ok(Json(s::open_shift(&st.db, &ctx, &b).await?))
}

#[derive(serde::Deserialize)]
struct ReportQuery {
    counted: Option<i64>,
    z_sum: Option<i64>,
}

async fn report(State(st): State<AppState>, ctx: Ctx, Query(q): Query<ReportQuery>) -> AppResult<Json<ShiftReport>> {
    Ok(Json(s::report(&st.db, &ctx, q.counted, q.z_sum).await?))
}

async fn close_shift(
    State(st): State<AppState>,
    ctx: Ctx,
    Json(b): Json<CloseShiftInput>,
) -> AppResult<Json<ShiftReport>> {
    Ok(Json(s::close_shift(&st.db, &ctx, &b).await?))
}

async fn add_staff(State(st): State<AppState>, ctx: Ctx, Json(b): Json<StaffInput>) -> AppResult<Json<PosState>> {
    Ok(Json(s::add_staff(&st.db, &ctx, &b).await?))
}

async fn duty(State(st): State<AppState>, ctx: Ctx) -> AppResult<Json<DutyState>> {
    Ok(Json(s::duty::state(&st.db, &ctx).await?))
}

async fn add_duty(State(st): State<AppState>, ctx: Ctx, Json(b): Json<StaffInput>) -> AppResult<Json<DutyState>> {
    Ok(Json(s::duty::add(&st.db, &ctx, &b).await?))
}

async fn end_duty(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(user): Path<Uuid>,
    Json(b): Json<StaffInput>,
) -> AppResult<Json<DutyState>> {
    Ok(Json(s::duty::end(&st.db, &ctx, user, &b).await?))
}

async fn identify(State(st): State<AppState>, ctx: Ctx, Json(b): Json<StaffInput>) -> AppResult<Json<StaffPerson>> {
    Ok(Json(s::identify(&st.db, &ctx, &b).await?))
}

async fn end_staff(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(user): Path<Uuid>,
    Json(b): Json<StaffInput>,
) -> AppResult<Json<PosState>> {
    Ok(Json(s::end_staff(&st.db, &ctx, user, &b).await?))
}

async fn quote(State(st): State<AppState>, ctx: Ctx, Json(b): Json<QuoteInput>) -> AppResult<Json<QuoteView>> {
    Ok(Json(s::quote(&st.db, &ctx, st.discounts.as_ref(), &b).await?))
}

/// Подтверждение ручной скидки или продажи без остатка до оплаты (замечания 424, 434).
async fn approve(State(st): State<AppState>, ctx: Ctx, Json(b): Json<ApproveInput>) -> AppResult<StatusCode> {
    s::approve(&st.db, &ctx, st.discounts.as_ref(), &b).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn remove_line(State(st): State<AppState>, ctx: Ctx, Json(b): Json<RemoveLineInput>) -> AppResult<StatusCode> {
    s::remove_line(&st.db, &ctx, &b).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn create_check(State(st): State<AppState>, ctx: Ctx, Json(b): Json<CheckInput>) -> AppResult<Json<CheckView>> {
    Ok(Json(s::create_check(&st.db, &ctx, st.discounts.as_ref(), &b).await?))
}

async fn shift_checks(State(st): State<AppState>, ctx: Ctx) -> AppResult<Json<Vec<CheckSummary>>> {
    Ok(Json(s::shift_checks(&st.db, &ctx).await?))
}

async fn check(State(st): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<Json<CheckView>> {
    Ok(Json(s::view(&st.db, &ctx, id).await?))
}

async fn set_fiscal(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<FiscalInput>,
) -> AppResult<Json<CheckView>> {
    Ok(Json(s::set_fiscal(&st.db, &ctx, id, &b).await?))
}

async fn search(
    State(st): State<AppState>,
    ctx: Ctx,
    Query(q): Query<CheckSearch>,
) -> AppResult<Json<Vec<CheckSummary>>> {
    Ok(Json(s::search(&st.db, &ctx, &q).await?))
}

async fn by_code(State(st): State<AppState>, ctx: Ctx, Path(code): Path<String>) -> AppResult<Json<CheckView>> {
    Ok(Json(s::by_code(&st.db, &ctx, &code).await?))
}

async fn set_z(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<ZInput>,
) -> AppResult<Json<ShiftReport>> {
    Ok(Json(s::set_z(&st.db, &ctx, id, &b).await?))
}

async fn resume(State(st): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<Json<CheckView>> {
    Ok(Json(s::resume(&st.db, &ctx, id).await?))
}

async fn delete_held(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<DeleteHeldInput>,
) -> AppResult<StatusCode> {
    s::delete_held(&st.db, &ctx, id, &b).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn printed(State(st): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<StatusCode> {
    s::printed(&st.db, &ctx, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn receipt_printed(State(st): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<StatusCode> {
    s::lists::printed(&st.db, &ctx, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn quote_return(
    State(st): State<AppState>,
    ctx: Ctx,
    Json(b): Json<ReturnQuoteInput>,
) -> AppResult<Json<ReturnQuote>> {
    Ok(Json(s::quote_return(&st.db, &ctx, &b).await?))
}

async fn return_check(State(st): State<AppState>, ctx: Ctx, Json(b): Json<ReturnInput>) -> AppResult<Json<CheckView>> {
    Ok(Json(s::return_check(&st.db, &ctx, &b).await?))
}

async fn cash_fix(State(st): State<AppState>, ctx: Ctx, Json(b): Json<CashFixInput>) -> AppResult<Json<PosState>> {
    Ok(Json(s::cash_fix(&st.db, &ctx, &b).await?))
}

async fn cash_op(State(st): State<AppState>, ctx: Ctx, Json(b): Json<CashOpInput>) -> AppResult<Json<PosState>> {
    Ok(Json(s::cash_op(&st.db, &ctx, &b).await?))
}

async fn shift_detail(State(st): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<Json<ShiftDetail>> {
    Ok(Json(s::shift_detail(&st.db, &ctx, id).await?))
}

/// «Продажи › Чеки» (макет Trade; замечания 274 / 324).
async fn receipts(State(st): State<AppState>, ctx: Ctx, Query(q): Query<ReceiptQuery>) -> AppResult<Json<ReceiptList>> {
    Ok(Json(s::lists::receipts(&st.db, &ctx, &q).await?))
}

async fn receipt(State(st): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<Json<CheckView>> {
    Ok(Json(s::lists::receipt(&st.db, &ctx, id).await?))
}

/// «Деньги › Касса» — смены (макет Shifts; замечания 274 / 324).
async fn shifts(State(st): State<AppState>, ctx: Ctx, Query(q): Query<ShiftQuery>) -> AppResult<Json<ShiftList>> {
    Ok(Json(s::lists::shifts(&st.db, &ctx, &q).await?))
}

/// Продажи по всем акциям магазина — столбцы списка «Акции».
async fn promo_sales(State(st): State<AppState>, ctx: Ctx) -> AppResult<Json<Vec<PromoSales>>> {
    Ok(Json(s::promos::sales(&st.db, &ctx).await?))
}

async fn promo_sales_view(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
) -> AppResult<Json<PromoSalesView>> {
    Ok(Json(s::promos::view(&st.db, &ctx, id).await?))
}
