//! HTTP-маршруты `/api/v1/auth`. У каждого маршрута — уровень доступа (ТЗ 12.2 «Права»).

use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::{Extension, Json};
use chrono::Utc;
use contracts::Permission;
use contracts::api::{
    AskAnswer, AskInput, AskView, BadgeLoginRequest, ChangePasswordRequest, ChangePinRequest, ConfirmPerson,
    Confirmation, CreateRoleRequest, DeleteRoleRequest, DeviceOwnerRequest, DeviceTillRequest, FaceConfirm,
    FaceEnableRequest, FaceLoginRequest, FaceLoginStart, FaceStart, FaceStartRequest, FaceStatus, LockScreenUser,
    LoginResponse, Me, OwnerStore, PhoneCode, PhoneCodeRequest, PinLoginRequest, RegisterDeviceRequest,
    RegisterDeviceResponse, RegisterPeopleRequest, RenameRoleRequest, RoleDetail, RoleSummary, SaveRoleRequest,
    SaveSecuritySettings, SecurityOverview, SecuritySettings, StoreDevice,
};
use platform::{Access, AppResult, AppState, Ctx, Routes};

use uuid::Uuid;

use crate::services::{asks, face, login, roles as role_service};

pub fn routes() -> Routes {
    Routes::new()
        .post("/devices/register", Access::Public, register_device)
        .post("/devices/register/stores", Access::Public, register_stores)
        .post("/devices/register/people", Access::Public, register_people)
        .get(
            "/devices",
            Access::Permission(Permission::SettingsDevices),
            store_devices,
        )
        .post(
            "/devices/{id}/owner",
            Access::Permission(Permission::SettingsDevices),
            device_owner,
        )
        .post(
            "/devices/{id}/till",
            Access::Permission(Permission::SettingsDevices),
            device_till,
        )
        .post(
            "/devices/{id}/unlink",
            Access::Permission(Permission::SettingsDevices),
            unlink_other,
        )
        .post(
            "/devices/codes",
            Access::Permission(Permission::SettingsDevices),
            phone_code,
        )
        .post(
            "/devices/codes/{user}/cancel",
            Access::Permission(Permission::SettingsDevices),
            cancel_phone_code,
        )
        .post("/password/change", Access::Session, change_password)
        .get(
            "/security/overview",
            Access::Permission(Permission::SettingsSecurity),
            security_overview,
        )
        .post(
            "/devices/unlink",
            Access::Permission(Permission::SettingsCompany),
            unlink_device,
        )
        .get("/lock-screen/users", Access::Device, lock_screen_users)
        .get("/confirmers", Access::Session, confirmers)
        .post("/login/pin", Access::Device, login_pin)
        .post("/login/badge", Access::Device, login_badge)
        .post("/login/computer", Access::Device, computer_session)
        .post("/login/face/start", Access::Device, face_login_start)
        .post("/login/face", Access::Device, face_login)
        .get("/face", Access::Session, face_status)
        .post("/face/start", Access::Session, face_start)
        .post("/face", Access::Session, face_enable)
        .post("/face/off", Access::Session, face_disable)
        .post("/confirm/face/start", Access::Session, face_confirm_start)
        .post("/confirm/face", Access::Session, face_confirm)
        .post("/asks", Access::Session, ask)
        .get("/asks/{id}", Access::Session, ask_view)
        .post("/asks/{id}/cancel", Access::Session, ask_cancel)
        .post("/asks/{id}/answer", Access::Session, ask_answer)
        .post("/logout/{kind}", Access::Session, logout)
        // То же от компьютера магазина: сотрудника он проверил сам, сессии на сервере учёта у того может не быть.
        .post("/computer/{user}/asks", Access::Device, computer_ask)
        .get("/computer/{user}/asks/{id}", Access::Device, computer_ask_view)
        .post("/computer/{user}/asks/{id}/cancel", Access::Device, computer_ask_cancel)
        .get("/me", Access::Session, me)
        .post("/pin/change", Access::Session, change_pin)
        .get("/roles", Access::Permission(Permission::SettingsRoles), roles)
        .get(
            "/roles/{id}",
            Access::Permission(Permission::SettingsRoles),
            role_detail,
        )
        .post(
            "/roles/{id}/name",
            Access::Permission(Permission::SettingsRoles),
            rename_role,
        )
        .get(
            "/security",
            Access::Permission(Permission::SettingsSecurity),
            get_security,
        )
        .post(
            "/security",
            Access::Permission(Permission::SettingsSecurity),
            save_security,
        )
        .post("/roles", Access::Permission(Permission::SettingsRoles), create_role)
        .post("/roles/{id}", Access::Permission(Permission::SettingsRoles), save_role)
        .post(
            "/roles/{id}/delete",
            Access::Permission(Permission::SettingsRoles),
            delete_role,
        )
}

async fn logout(State(s): State<AppState>, ctx: Ctx, Path(kind): Path<String>) -> AppResult<StatusCode> {
    login::logout(&s.db, &ctx, &kind).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn get_security(State(s): State<AppState>, ctx: Ctx) -> AppResult<Json<SecuritySettings>> {
    Ok(Json(crate::services::security::get(&s.db, &ctx).await?))
}

async fn save_security(
    State(s): State<AppState>,
    ctx: Ctx,
    Json(b): Json<SaveSecuritySettings>,
) -> AppResult<Json<SecuritySettings>> {
    Ok(Json(crate::services::security::save(&s.db, &ctx, &b).await?))
}

/// «Отвязать этот компьютер» из меню магазина — с PIN-кодом владельца (§8.3; замечание 5 к b1.5).
async fn unlink_device(
    State(s): State<AppState>,
    ctx: Ctx,
    Json(req): Json<DeleteRoleRequest>,
) -> AppResult<StatusCode> {
    let who = crate::services::devices::confirm_unlink(&s.db, &ctx, &req).await?;
    module_core::devices::unlink(&s.db, ctx.device()?, Some((who.user_id, who.by))).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Отвязать другое устройство магазина (ADR-0109).
async fn unlink_other(
    State(s): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(req): Json<DeleteRoleRequest>,
) -> AppResult<StatusCode> {
    crate::services::devices::revoke(&s.db, &ctx, id, &req).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn phone_code(
    State(s): State<AppState>,
    ctx: Ctx,
    Json(req): Json<PhoneCodeRequest>,
) -> AppResult<Json<PhoneCode>> {
    Ok(Json(crate::services::phone::issue(&s.db, &ctx, &req).await?))
}

async fn cancel_phone_code(State(s): State<AppState>, ctx: Ctx, Path(user): Path<Uuid>) -> AppResult<StatusCode> {
    crate::services::phone::cancel(&s.db, &ctx, user).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn change_password(
    State(s): State<AppState>,
    ctx: Ctx,
    Json(req): Json<ChangePasswordRequest>,
) -> AppResult<StatusCode> {
    login::change_password(&s.db, &ctx, &req).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn security_overview(State(s): State<AppState>, ctx: Ctx) -> AppResult<Json<SecurityOverview>> {
    Ok(Json(crate::services::security::overview(&s.db, &ctx).await?))
}

async fn register_device(
    State(s): State<AppState>,
    Json(req): Json<RegisterDeviceRequest>,
) -> AppResult<Json<RegisterDeviceResponse>> {
    Ok(Json(login::register_device(&s.db, &req).await?))
}

async fn register_stores(
    State(s): State<AppState>,
    Json(req): Json<RegisterPeopleRequest>,
) -> AppResult<Json<Vec<OwnerStore>>> {
    Ok(Json(login::owner_stores(&s.db, &req.email, &req.password).await?))
}

async fn register_people(
    State(s): State<AppState>,
    Json(req): Json<RegisterPeopleRequest>,
) -> AppResult<Json<Vec<LockScreenUser>>> {
    Ok(Json(login::register_people(&s.db, &req).await?))
}

async fn store_devices(State(s): State<AppState>, ctx: Ctx) -> AppResult<Json<Vec<StoreDevice>>> {
    Ok(Json(crate::services::devices::list(&s.db, &ctx).await?))
}

async fn device_owner(
    State(s): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(req): Json<DeviceOwnerRequest>,
) -> AppResult<StatusCode> {
    crate::services::devices::set_owner(&s.db, &ctx, id, &req).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn device_till(
    State(s): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(req): Json<DeviceTillRequest>,
) -> AppResult<StatusCode> {
    crate::services::devices::set_till(&s.db, &ctx, id, &req).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn confirmers(State(s): State<AppState>, ctx: Ctx) -> AppResult<Json<Vec<ConfirmPerson>>> {
    Ok(Json(crate::services::confirm::people(&s.db, &ctx).await?))
}

async fn lock_screen_users(State(s): State<AppState>, ctx: Ctx) -> AppResult<Json<Vec<LockScreenUser>>> {
    Ok(Json(login::lock_screen_users(&s.db, ctx.device()?).await?))
}

async fn login_pin(
    State(s): State<AppState>,
    ctx: Ctx,
    Json(req): Json<PinLoginRequest>,
) -> AppResult<Json<LoginResponse>> {
    Ok(Json(
        login::login_pin(&s.db, &s.sessions, &ctx, req.user_id, &req.pin, Utc::now()).await?,
    ))
}

async fn login_badge(
    State(s): State<AppState>,
    ctx: Ctx,
    Json(req): Json<BadgeLoginRequest>,
) -> AppResult<Json<LoginResponse>> {
    Ok(Json(
        login::login_badge(&s.db, &s.sessions, &ctx, &req.code, Utc::now()).await?,
    ))
}

async fn computer_session(
    State(s): State<AppState>,
    ctx: Ctx,
    Json(req): Json<Confirmation>,
) -> AppResult<Json<LoginResponse>> {
    Ok(Json(
        login::computer_session(&s.db, &s.sessions, &ctx, &req, Utc::now()).await?,
    ))
}

async fn face_login_start(State(s): State<AppState>, ctx: Ctx) -> AppResult<Json<FaceLoginStart>> {
    Ok(Json(face::login_start(&s.db, &ctx, Utc::now()).await?))
}

async fn face_login(
    State(s): State<AppState>,
    ctx: Ctx,
    Json(req): Json<FaceLoginRequest>,
) -> AppResult<Json<LoginResponse>> {
    Ok(Json(face::login(&s.db, &s.sessions, &ctx, &req, Utc::now()).await?))
}

async fn face_status(State(s): State<AppState>, ctx: Ctx) -> AppResult<Json<FaceStatus>> {
    Ok(Json(face::status(&s.db, &ctx).await?))
}

async fn face_start(
    State(s): State<AppState>,
    ctx: Ctx,
    Json(req): Json<FaceStartRequest>,
) -> AppResult<Json<FaceStart>> {
    Ok(Json(face::start(&s.db, &ctx, &req, Utc::now()).await?))
}

async fn face_enable(
    State(s): State<AppState>,
    ctx: Ctx,
    headers: HeaderMap,
    Json(req): Json<FaceEnableRequest>,
) -> AppResult<StatusCode> {
    let host = headers.get(header::HOST).and_then(|h| h.to_str().ok()).unwrap_or("");
    face::enable(&s.db, &ctx, host, &req, Utc::now()).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn face_disable(State(s): State<AppState>, ctx: Ctx) -> AppResult<StatusCode> {
    face::disable(&s.db, &ctx).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn face_confirm_start(State(s): State<AppState>, ctx: Ctx) -> AppResult<Json<FaceLoginStart>> {
    Ok(Json(face::confirm_start(&s.db, &ctx, Utc::now()).await?))
}

async fn face_confirm(
    State(s): State<AppState>,
    ctx: Ctx,
    Json(req): Json<FaceLoginRequest>,
) -> AppResult<Json<FaceConfirm>> {
    Ok(Json(face::confirm(&s.db, &ctx, &req, Utc::now()).await?))
}

async fn ask(State(s): State<AppState>, ctx: Ctx, Json(req): Json<AskInput>) -> AppResult<Json<AskView>> {
    Ok(Json(asks::ask(&s.db, &ctx, &req).await?))
}

/// На компьютере ответ сервера учёта уже приложен к запросу: его остаётся сохранить для самого действия.
async fn ask_view(
    State(s): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    from_server: Option<Extension<AskView>>,
) -> AppResult<Json<AskView>> {
    let Some(Extension(v)) = from_server else {
        return Ok(Json(asks::get(&s.db, &ctx, id).await?));
    };
    let mut tx = s.db.tenant_tx(ctx.tenant_id).await?;
    asks::keep(&mut tx, &ctx, &v).await?;
    tx.commit().await?;
    Ok(Json(v))
}

async fn ask_cancel(State(s): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<StatusCode> {
    asks::cancel(&s.db, &ctx, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn computer_ask(
    State(s): State<AppState>,
    ctx: Ctx,
    Path(user): Path<Uuid>,
    Json(req): Json<AskInput>,
) -> AppResult<Json<AskView>> {
    let ctx = asks::on_computer(&s.db, ctx, user).await?;
    Ok(Json(asks::ask(&s.db, &ctx, &req).await?))
}

async fn computer_ask_view(
    State(s): State<AppState>,
    ctx: Ctx,
    Path((user, id)): Path<(Uuid, Uuid)>,
) -> AppResult<Json<AskView>> {
    let ctx = asks::on_computer(&s.db, ctx, user).await?;
    Ok(Json(asks::get(&s.db, &ctx, id).await?))
}

async fn computer_ask_cancel(
    State(s): State<AppState>,
    ctx: Ctx,
    Path((user, id)): Path<(Uuid, Uuid)>,
) -> AppResult<StatusCode> {
    let ctx = asks::on_computer(&s.db, ctx, user).await?;
    asks::cancel(&s.db, &ctx, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn ask_answer(
    State(s): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(req): Json<AskAnswer>,
) -> AppResult<Json<AskView>> {
    Ok(Json(asks::answer(&s.db, &ctx, id, &req).await?))
}

async fn me(State(s): State<AppState>, ctx: Ctx) -> AppResult<Json<Me>> {
    Ok(Json(login::me(&s.db, &ctx).await?))
}

async fn change_pin(State(s): State<AppState>, ctx: Ctx, Json(req): Json<ChangePinRequest>) -> AppResult<StatusCode> {
    login::change_pin(&s.db, &ctx, &req.current_pin, &req.new_pin).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn roles(State(s): State<AppState>, ctx: Ctx) -> AppResult<Json<Vec<RoleSummary>>> {
    Ok(Json(login::roles(&s.db, &ctx).await?))
}

async fn rename_role(
    State(s): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(req): Json<RenameRoleRequest>,
) -> AppResult<StatusCode> {
    role_service::rename(&s.db, &ctx, id, &req.name).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn role_detail(
    State(s): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
) -> AppResult<Json<contracts::api::RoleDetail>> {
    Ok(Json(role_service::detail(&s.db, &ctx, id).await?))
}

async fn create_role(
    State(s): State<AppState>,
    ctx: Ctx,
    Json(req): Json<CreateRoleRequest>,
) -> AppResult<Json<RoleDetail>> {
    Ok(Json(role_service::create_role(&s.db, &ctx, &req).await?))
}

async fn save_role(
    State(s): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(req): Json<SaveRoleRequest>,
) -> AppResult<Json<RoleDetail>> {
    Ok(Json(role_service::save_role(&s.db, &ctx, id, &req, Utc::now()).await?))
}

async fn delete_role(
    State(s): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(req): Json<DeleteRoleRequest>,
) -> AppResult<StatusCode> {
    role_service::delete_role(&s.db, &ctx, id, &req, Utc::now()).await?;
    Ok(StatusCode::NO_CONTENT)
}
