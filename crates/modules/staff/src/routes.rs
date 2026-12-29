//! Маршруты `/api/v1/staff`: список и карточка сотрудников, PIN-коды, бейджи, доступ.

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use contracts::Permission;
use contracts::staff::{
    Badge, BadgesRequest, CloseAccess, EmployeeInput, EmployeeList, EmployeeRight, EmployeeView, NewEmployee, PayInput,
    PayScheme, PayrollReopen, StaffConfirm, TemporaryPin, Timesheet, TimesheetDayView, TimesheetFixInput,
    TimesheetQuery,
};
use platform::{Access, AppResult, AppState, Ctx, Routes};
use uuid::Uuid;

use crate::payroll::{self, actions as p};
use crate::services as s;

const EDIT: Access = Access::Permission(Permission::StaffEdit);
const TIMESHEET: Access = Access::Permission(Permission::StaffTimesheetView);
const PAY: Access = Access::Permission(Permission::StaffPayrollPay);

pub fn routes() -> Routes {
    Routes::new()
        .get("/employees", Access::Permission(Permission::StaffView), list)
        .post("/employees", Access::Permission(Permission::StaffEdit), create)
        .get("/employees/{id}", Access::Permission(Permission::StaffView), view)
        .post("/employees/{id}", Access::Permission(Permission::StaffEdit), update)
        .post("/employees/{id}/rights", EDIT, right)
        .post(
            "/employees/{id}/pin",
            Access::Permission(Permission::StaffBadges),
            reset_pin,
        )
        .post(
            "/employees/{id}/close",
            Access::Permission(Permission::StaffAccessClose),
            close,
        )
        .post(
            "/employees/{id}/open",
            Access::Permission(Permission::StaffAccessClose),
            open,
        )
        .post("/badges", Access::Permission(Permission::StaffBadges), badges)
        .get("/timesheet", TIMESHEET, timesheet)
        .get("/timesheet/{user}/{day}", TIMESHEET, day)
        .post("/timesheet/{user}/{day}", PAY, fix_day)
        .post("/employees/{id}/schemes", EDIT, save_scheme)
        .post("/employees/{id}/schemes/{scheme}/delete", EDIT, delete_scheme)
        .post("/payroll/entries", PAY, pay)
        .post("/payroll/entries/{id}/cancel", PAY, cancel)
        .post("/payroll/months/{month}/close", PAY, close_month)
        .post("/payroll/months/{month}/reopen", PAY, reopen_month)
}

async fn right(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<EmployeeRight>,
) -> AppResult<Json<EmployeeView>> {
    Ok(Json(s::set_right(&st.db, &ctx, id, &b).await?))
}

async fn timesheet(
    State(st): State<AppState>,
    ctx: Ctx,
    Query(q): Query<TimesheetQuery>,
) -> AppResult<Json<Timesheet>> {
    Ok(Json(payroll::timesheet(&st.db, &ctx, &q).await?))
}

async fn day(
    State(st): State<AppState>,
    ctx: Ctx,
    Path((user, day)): Path<(Uuid, String)>,
) -> AppResult<Json<TimesheetDayView>> {
    Ok(Json(payroll::day(&st.db, &ctx, user, &day).await?))
}

async fn fix_day(
    State(st): State<AppState>,
    ctx: Ctx,
    Path((user, day)): Path<(Uuid, String)>,
    Json(b): Json<TimesheetFixInput>,
) -> AppResult<StatusCode> {
    p::fix_day(&st.db, &ctx, user, &day, &b).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn save_scheme(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<PayScheme>,
) -> AppResult<StatusCode> {
    p::save_scheme(&st.db, &ctx, id, &b).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn delete_scheme(
    State(st): State<AppState>,
    ctx: Ctx,
    Path((id, scheme)): Path<(Uuid, Uuid)>,
) -> AppResult<StatusCode> {
    p::delete_scheme(&st.db, &ctx, id, scheme).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn pay(State(st): State<AppState>, ctx: Ctx, Json(b): Json<PayInput>) -> AppResult<StatusCode> {
    p::pay(&st.db, &ctx, &b).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn cancel(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<StaffConfirm>,
) -> AppResult<StatusCode> {
    p::cancel(&st.db, &ctx, id, &b).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn close_month(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(month): Path<String>,
    Json(b): Json<StaffConfirm>,
) -> AppResult<Json<Timesheet>> {
    Ok(Json(p::close(&st.db, &ctx, &month, &b).await?))
}

async fn reopen_month(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(month): Path<String>,
    Json(b): Json<PayrollReopen>,
) -> AppResult<Json<Timesheet>> {
    Ok(Json(p::reopen(&st.db, &ctx, &month, &b).await?))
}

async fn list(State(st): State<AppState>, ctx: Ctx) -> AppResult<Json<EmployeeList>> {
    Ok(Json(s::list(&st.db, &ctx).await?))
}

async fn view(State(st): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<Json<EmployeeView>> {
    Ok(Json(s::view(&st.db, &ctx, id).await?))
}

async fn create(State(st): State<AppState>, ctx: Ctx, Json(b): Json<EmployeeInput>) -> AppResult<Json<NewEmployee>> {
    Ok(Json(s::create(&st.db, &ctx, &b).await?))
}

async fn update(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<EmployeeInput>,
) -> AppResult<StatusCode> {
    s::update(&st.db, &ctx, id, &b).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn reset_pin(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<StaffConfirm>,
) -> AppResult<Json<TemporaryPin>> {
    Ok(Json(s::reset_pin(&st.db, &ctx, id, &b).await?))
}

async fn close(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<CloseAccess>,
) -> AppResult<StatusCode> {
    s::close(&st.db, &ctx, id, &b).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn open(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<StaffConfirm>,
) -> AppResult<Json<TemporaryPin>> {
    Ok(Json(s::open(&st.db, &ctx, id, &b).await?))
}

async fn badges(State(st): State<AppState>, ctx: Ctx, Json(b): Json<BadgesRequest>) -> AppResult<Json<Vec<Badge>>> {
    Ok(Json(s::badges(&st.db, &ctx, &b).await?))
}
