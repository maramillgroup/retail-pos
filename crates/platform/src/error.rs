//! Типизированные ошибки и их вид в ответе API.

use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use contracts::api::ApiError;

/// Код ошибки функции базы `node_no()`: у компьютера нет номера для чеков и документов.
const NO_NUMBER: &str = "RP001";

pub type AppResult<T> = Result<T, AppError>;

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("{}", i18n::tr("error-unauthorized"))]
    Unauthorized,
    #[error("{}", i18n::tr("error-device-unknown"))]
    DeviceUnknown,
    #[error("{}", i18n::tr("error-forbidden"))]
    Forbidden,
    #[error("{}", i18n::tr("error-not-found"))]
    NotFound,
    #[error("{0}")]
    Validation(String),
    /// На этом компьютере нет открытой смены: операция с наличными кассы невозможна.
    #[error("{0}")]
    NoShift(String),
    #[error("{}", i18n::tr("error-wrong-pin"))]
    WrongPin,
    #[error("{}", i18n::t!("error-locked", minutes = .0))]
    Locked(i64),
    /// Слишком много попыток (регистрация компьютера, замечание 223): текст — с тем, сколько ждать.
    #[error("{0}")]
    TooMany(String),
    /// Запись изменили на другом компьютере (§8.6 «конфликт версий»).
    #[error("{0}")]
    Conflict(String),
    /// Чек, возврат или кассовая операция с этим номером уже проведены, а прислали другое (замечание 1101).
    #[error("{0}")]
    AlreadyPosted(String),
    /// Полную инвентаризацию не начать: касса с открытой сменой без связи. Владелец может начать под свою ответственность.
    #[error("{0}")]
    RegistersOffline(String),
    /// Данные магазина восстановлены из копии: компьютер должен загрузить их заново (ADR-0068).
    #[error("{}", i18n::tr("error-data-restored"))]
    DataRestored,
    #[error("{}", i18n::tr("error-confirm-required"))]
    ConfirmRequired,
    /// Неверный PIN в окне подтверждения: не 401, чтобы приложение не завершало сессию.
    #[error("{}", i18n::tr("error-wrong-pin"))]
    ConfirmWrongPin,
    #[error("ошибка настройки: {0}")]
    Config(String),
    /// У компьютера ещё нет номера для чеков и документов (замечание 483).
    #[error("{}", i18n::tr("error-no-number"))]
    NoNumber,
    /// Сервер учёта старше программы: он не поймёт её данных (483а).
    #[error("{}", i18n::tr("error-server-old"))]
    ServerOld,
    #[error("ошибка базы данных")]
    Db(sqlx::Error),
    #[error("ошибка миграции")]
    Migrate(#[from] sqlx::migrate::MigrateError),
    #[error("внутренняя ошибка: {0}")]
    Internal(String),
}

impl From<sqlx::Error> for AppError {
    fn from(e: sqlx::Error) -> AppError {
        match &e {
            sqlx::Error::Database(d) if d.code().as_deref() == Some(NO_NUMBER) => AppError::NoNumber,
            _ => AppError::Db(e),
        }
    }
}

impl AppError {
    fn status_and_code(&self) -> (StatusCode, &'static str) {
        match self {
            AppError::Unauthorized => (StatusCode::UNAUTHORIZED, "unauthorized"),
            AppError::DeviceUnknown => (StatusCode::UNAUTHORIZED, "device_unknown"),
            AppError::Forbidden => (StatusCode::FORBIDDEN, "forbidden"),
            AppError::NotFound => (StatusCode::NOT_FOUND, "not_found"),
            AppError::Validation(_) => (StatusCode::UNPROCESSABLE_ENTITY, "validation"),
            AppError::NoShift(_) => (StatusCode::UNPROCESSABLE_ENTITY, "no_shift"),
            AppError::WrongPin => (StatusCode::UNAUTHORIZED, "wrong_pin"),
            AppError::Locked(_) => (StatusCode::LOCKED, "locked"),
            AppError::TooMany(_) => (StatusCode::TOO_MANY_REQUESTS, "too_many"),
            AppError::Conflict(_) => (StatusCode::CONFLICT, "conflict"),
            AppError::AlreadyPosted(_) => (StatusCode::CONFLICT, "already_posted"),
            AppError::RegistersOffline(_) => (StatusCode::CONFLICT, "registers_offline"),
            AppError::NoNumber => (StatusCode::CONFLICT, "no_number"),
            AppError::ServerOld => (StatusCode::CONFLICT, "server_old"),
            AppError::DataRestored => (StatusCode::CONFLICT, "data_restored"),
            AppError::ConfirmRequired => (StatusCode::PRECONDITION_REQUIRED, "confirm_required"),
            AppError::ConfirmWrongPin => (StatusCode::UNPROCESSABLE_ENTITY, "wrong_pin"),
            AppError::Config(_) | AppError::Db(_) | AppError::Migrate(_) | AppError::Internal(_) => {
                (StatusCode::INTERNAL_SERVER_ERROR, "internal")
            }
        }
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let (status, code) = self.status_and_code();
        if status.is_server_error() {
            tracing::error!(error = ?self, "request failed");
        }
        let message = if status.is_server_error() {
            i18n::tr("error-internal").to_owned()
        } else {
            self.to_string()
        };
        (
            status,
            Json(ApiError {
                code: code.into(),
                message,
            }),
        )
            .into_response()
    }
}
