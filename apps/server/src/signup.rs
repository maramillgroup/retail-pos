//! Магазин создаёт сам владелец на первом экране программы, забытый пароль он восстанавливает кодом из письма
//! (ADR-0110). Только на сервере учёта: у сервера ПК этих маршрутов нет.

use std::net::{IpAddr, Ipv4Addr};
use std::sync::Arc;

use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::{Extension, Json};
use contracts::api::{
    CreateStoreRequest, CreateStoreResponse, EmailCodePurpose, EmailCodeRequest, RegisterDeviceRequest,
    ResetPasswordRequest, SignupInfo,
};
use module_auth::services::owner::Claim;
use module_auth::services::{login, owner};
use module_core::tenants;
use platform::{Access, AppError, AppResult, AppState, Db, Routes};
use uuid::Uuid;

use crate::mail::{Mailer, Smtp};
use crate::new_store::{self, StoreFile};

/// Правила сервера: открыто ли создание магазинов, пределы и отправка писем.
#[derive(Clone)]
pub struct Signup {
    pub open: bool,
    /// Новых магазинов с одного адреса в интернете за час и со всех адресов за сутки.
    pub per_hour: i64,
    pub per_day: i64,
    /// Писем со всех адресов за сутки: у почтового ящика свой предел.
    pub mails_per_day: i64,
    pub mail: Option<Arc<dyn Mailer>>,
}

/// Писем и попыток ввести код с одного адреса в интернете за час.
const CODES_PER_HOUR: i64 = 20;

impl Signup {
    /// `RETAIL_STORE_SIGNUP=1` открывает создание магазинов; пределы — `RETAIL_STORES_PER_HOUR`, `RETAIL_STORES_PER_DAY`,
    /// `RETAIL_MAILS_PER_DAY`; письма — [`Smtp::from_env`].
    pub fn from_env() -> Signup {
        let number = |name: &str, default: i64| {
            std::env::var(name)
                .ok()
                .and_then(|v| v.trim().parse().ok())
                .filter(|n| *n > 0)
                .unwrap_or(default)
        };
        let mail = Smtp::from_env().unwrap_or_else(|e| {
            tracing::error!("письма не отправляются: {e}");
            None
        });
        Signup {
            open: std::env::var("RETAIL_STORE_SIGNUP").is_ok_and(|v| v.trim() == "1"),
            per_hour: number("RETAIL_STORES_PER_HOUR", 10),
            per_day: number("RETAIL_STORES_PER_DAY", 50),
            mails_per_day: number("RETAIL_MAILS_PER_DAY", 300),
            mail: mail.map(|m| Arc::new(m) as Arc<dyn Mailer>),
        }
    }
}

pub(crate) fn routes() -> Routes {
    Routes::new()
        .get("/signup", Access::Public, info)
        .post("/signup", Access::Public, create)
        .post("/code", Access::Public, send_code)
        .post("/password", Access::Public, reset_password)
}

/// Адрес посетителя ставит Caddy: он последний в `X-Forwarded-For`, всё левее мог прислать сам посетитель.
pub(crate) fn ip(h: &HeaderMap) -> IpAddr {
    h.get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.rsplit(',').next())
        .and_then(|v| v.trim().parse().ok())
        .unwrap_or(IpAddr::V4(Ipv4Addr::UNSPECIFIED))
}

fn refuse<T>(text: &str) -> AppResult<T> {
    Err(AppError::Validation(text.into()))
}

async fn info(Extension(rules): Extension<Signup>) -> Json<SignupInfo> {
    Json(SignupInfo {
        open: rules.open,
        mail: rules.mail.is_some(),
    })
}

async fn create(
    State(st): State<AppState>,
    Extension(rules): Extension<Signup>,
    headers: HeaderMap,
    Json(req): Json<CreateStoreRequest>,
) -> AppResult<Json<CreateStoreResponse>> {
    Ok(Json(create_store(&st.db, &rules, ip(&headers), &req).await?))
}

async fn create_store(db: &Db, rules: &Signup, ip: IpAddr, req: &CreateStoreRequest) -> AppResult<CreateStoreResponse> {
    if !rules.open {
        return refuse(i18n::tr("store-signup-closed"));
    }
    check(req)?;
    owner::take(db, "store", ip, rules.per_hour, rules.per_day).await?;
    // Неверный пароль считается здесь же, как при подключении устройства: перебирать его через эту форму нельзя.
    let taken = owner::exists(db, &req.email).await?;
    let stores = if taken {
        login::owner_stores(db, &req.email, &req.password)
            .await
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    let new_owner = stores.is_empty();
    if new_owner && rules.mail.is_some() {
        owner::check_code(db, &req.email, EmailCodePurpose::Signup, &req.code).await?;
    }
    if taken && new_owner {
        return refuse(i18n::tr("store-email-taken"));
    }
    let tenant_id = req.request_id;
    let mut tx = db.tenant_tx(tenant_id).await?;
    let first_name = match owner::claim(&mut tx, tenant_id, &req.email, &req.password).await? {
        Claim::Taken => return refuse(i18n::tr("store-email-taken")),
        // Ответ не дошёл, и владелец нажал ещё раз: магазин уже есть, второго не создаём.
        Claim::Owner {
            already: Some(owner_id),
            ..
        } => {
            tx.commit().await?;
            return connect(db, req, tenant_id, owner_id).await;
        }
        Claim::Owner { .. } if !req.another => return Ok(CreateStoreResponse::HasStores { stores }),
        Claim::Owner { first_name, .. } => Some(first_name),
        Claim::New => None,
    };
    let typed = req.owner_name.trim();
    let store = StoreFile {
        name: req.store_name.clone(),
        city: req.city.clone(),
        owner_email: req.email.clone(),
        owner_first_name: if typed.is_empty() {
            first_name.unwrap_or_default()
        } else {
            typed.to_owned()
        },
        ..StoreFile::default()
    };
    let user = new_store::insert(&mut tx, tenant_id, &store, &req.password, true).await?;
    owner::set_own_pin(&mut tx, user.user_id, &req.pin).await?;
    if new_owner && rules.mail.is_some() {
        owner::use_code(&mut tx, &req.email, EmailCodePurpose::Signup).await?;
    }
    tx.commit().await?;
    connect(db, req, tenant_id, user.user_id).await
}

/// Поля формы — до любых записей; пароль и PIN-код — по тем же правилам, что и в программе.
fn check(req: &CreateStoreRequest) -> AppResult<()> {
    let fits = |v: &str, max: usize| (1..=max).contains(&v.trim().chars().count()) && !v.chars().any(char::is_control);
    if !fits(&req.store_name, 120) {
        return refuse(i18n::tr("store-name-length"));
    }
    if !fits(&req.city, 60) {
        return refuse(i18n::tr("store-city-length"));
    }
    // Имя пустым бывает только у ещё одного магазина: владелец уже известен.
    if !(req.another && req.owner_name.trim().is_empty() || fits(&req.owner_name, 60)) {
        return refuse(i18n::tr("staff-name-length"));
    }
    if !owner::email_ok(&req.email) {
        return refuse(i18n::tr("email-wrong"));
    }
    owner::reject_secrets(&req.password, Some(&req.pin))
}

/// Подключает устройство, с которого создают магазин, — так же, как по e-mail и паролю владельца.
async fn connect(db: &Db, req: &CreateStoreRequest, tenant_id: Uuid, owner_id: Uuid) -> AppResult<CreateStoreResponse> {
    let mut tx = db.tenant_tx(tenant_id).await?;
    let store_id = tenants::main_store(&mut tx).await?;
    tx.commit().await?;
    let device = login::register_device(
        db,
        &RegisterDeviceRequest {
            email: req.email.clone(),
            password: req.password.clone(),
            device_name: req.device_name.clone(),
            platform: req.platform.clone(),
            app_version: req.app_version.clone(),
            owner_user_id: req.personal.then_some(owner_id),
            store_id,
        },
    )
    .await?;
    Ok(CreateStoreResponse::Created {
        device_token: device.device_token,
        store_name: device.store_name,
        owner_id,
    })
}

async fn send_code(
    State(st): State<AppState>,
    Extension(rules): Extension<Signup>,
    headers: HeaderMap,
    Json(req): Json<EmailCodeRequest>,
) -> AppResult<StatusCode> {
    let Some(mail) = rules.mail.clone() else {
        return refuse(i18n::tr("email-off"));
    };
    let signup = req.purpose == EmailCodePurpose::Signup;
    if signup && !rules.open {
        return refuse(i18n::tr("store-signup-closed"));
    }
    if !owner::email_ok(&req.email) {
        return refuse(i18n::tr("email-wrong"));
    }
    owner::take(&st.db, "mail", ip(&headers), CODES_PER_HOUR, rules.mails_per_day).await?;
    let code = owner::new_code(&st.db, &req.email, req.purpose).await?;
    let minutes = owner::CODE_MINUTES;
    let (subject, text) = if signup {
        (
            i18n::tr("email-signup-subject"),
            i18n::t!("email-signup-text", code = code, minutes = minutes),
        )
    } else {
        (
            i18n::tr("email-password-subject"),
            i18n::t!("email-password-text", code = code, minutes = minutes),
        )
    };
    let to = req.email.trim().to_owned();
    if signup {
        if let Err(e) = mail.send(&to, subject, &text).await {
            tracing::error!("письмо с кодом не отправлено: {e}");
            owner::code_not_sent(&st.db, &to, req.purpose).await?;
            return refuse(i18n::tr("email-not-sent"));
        }
        return Ok(StatusCode::NO_CONTENT);
    }
    // Письмо уходит после ответа: ни по ответу, ни по его времени не узнать, есть ли такой владелец.
    let db = st.db.clone();
    tokio::spawn(async move {
        match owner::exists(&db, &to).await {
            Ok(true) => {
                if let Err(e) = mail.send(&to, subject, &text).await {
                    tracing::error!("письмо для восстановления пароля не отправлено: {e}");
                }
            }
            Ok(false) => {}
            Err(e) => tracing::error!("восстановление пароля: {e}"),
        }
    });
    Ok(StatusCode::NO_CONTENT)
}

async fn reset_password(
    State(st): State<AppState>,
    Extension(rules): Extension<Signup>,
    headers: HeaderMap,
    Json(req): Json<ResetPasswordRequest>,
) -> AppResult<StatusCode> {
    if rules.mail.is_none() {
        return refuse(i18n::tr("email-off"));
    }
    owner::take(&st.db, "password", ip(&headers), CODES_PER_HOUR, rules.mails_per_day).await?;
    owner::reset_password(&st.db, &req.email, &req.code, &req.new_password).await?;
    Ok(StatusCode::NO_CONTENT)
}
