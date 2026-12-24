//! Покупатели (ТЗ §4.4, §6.6, §9.3; ADR-0066). Покупателя создаёт только он сам на странице регистрации сервера;
//! сотрудники смотрят и правят карточку, касса находит его по телефону.

mod repo;
mod routes;
mod services;
mod settings;
mod signup;

use chrono::{DateTime, NaiveDate, Utc};
use platform::AppResult;
use sqlx::PgConnection;
use uuid::Uuid;

pub use repo::{Person, people};
pub(crate) use routes::{public_routes, routes};
pub use services::{erase_expired, spawn_retention};

/// Что нужно для скидки ко дню рождения (ТЗ §7.5).
#[derive(Debug, Clone, sqlx::FromRow)]
pub struct BirthdayInfo {
    pub birth_date: Option<NaiveDate>,
    pub registered_at: DateTime<Utc>,
    pub last_birthday_discount_at: Option<NaiveDate>,
    /// Принял действующую версию правил; без этого персональные скидки не действуют (ADR-0066).
    pub rules_accepted: bool,
}

/// `None` — покупателя нет или его данные удалены.
pub async fn birthday_info(conn: &mut PgConnection, customer_id: Uuid) -> AppResult<Option<BirthdayInfo>> {
    repo::birthday_info(conn, customer_id).await
}

/// Отметить день, когда покупатель получил скидку ко дню рождения: она даётся раз в год.
pub async fn set_birthday_discount(conn: &mut PgConnection, customer_id: Uuid, date: NaiveDate) -> AppResult<()> {
    repo::set_birthday_discount(conn, customer_id, date).await
}
