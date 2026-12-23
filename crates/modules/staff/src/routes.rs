//! Маршруты `/api/v1/staff`: список и карточка сотрудников, PIN-коды, бейджи, доступ.

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use contracts::Permission;
use contracts::staff::{
    Badge, BadgesRequest, CloseAccess, EmployeeInput, EmployeeList, EmployeeView, NewEmployee, StaffConfirm,
    TemporaryPin,
};
use platform::{Access, AppResult, AppState, Ctx, Routes};
use uuid::Uuid;

use crate::services as s;

pub fn routes() -> Routes {
    Routes::new()
        .get("/employees", Access::Permission(Permission::StaffView), list)
        .post("/employees", Access::Permission(Permission::StaffEdit), create)
        .get("/employees/{id}", Access::Permission(Permission::StaffView), view)
        .post("/employees/{id}", Access::Permission(Permission::StaffEdit), update)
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
