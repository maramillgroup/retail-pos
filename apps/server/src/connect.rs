//! Телефон сотрудника подключают одноразовым кодом (ADR-0117). Входа ещё нет, магазин — по коду из адреса страницы
//! `/phone/?s=<код>`. Только на сервере учёта: у сервера ПК этих маршрутов нет.

use axum::Json;
use axum::extract::State;
use axum::http::HeaderMap;
use contracts::api::{PhoneCodeCheck, PhoneCodeConnect, PhoneCodeFor, PhoneConnected};
use module_auth::services::{owner, phone};
use platform::http::client_ip as ip;
use platform::{Access, AppError, AppResult, AppState, Routes};
use uuid::Uuid;

/// Обращений с одного адреса в интернете за час: у всех сотрудников магазина он бывает один. Второе — всего за сутки.
const PER_HOUR: i64 = 60;
const PER_DAY: i64 = 10_000;

pub(crate) fn routes() -> Routes {
    Routes::new()
        .post("/check", Access::Public, check)
        .post("/connect", Access::Public, connect)
}

async fn shop(st: &AppState, headers: &HeaderMap, code: &str) -> AppResult<Uuid> {
    owner::take(&st.db, "phone", ip(headers), PER_HOUR, PER_DAY).await?;
    match module_sales::customers::shop_tenant(&st.db, code).await {
        // Магазина нет — для телефона это такой же неверный код.
        Err(AppError::NotFound) => Err(AppError::Validation(i18n::tr("phone-code-wrong").into())),
        found => found,
    }
}

async fn check(
    State(st): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<PhoneCodeCheck>,
) -> AppResult<Json<PhoneCodeFor>> {
    let tenant = shop(&st, &headers, &req.shop).await?;
    Ok(Json(phone::check(&st.db, tenant, &req.code).await?))
}

async fn connect(
    State(st): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<PhoneCodeConnect>,
) -> AppResult<Json<PhoneConnected>> {
    let tenant = shop(&st, &headers, &req.shop).await?;
    Ok(Json(phone::connect(&st.db, tenant, &req).await?))
}
