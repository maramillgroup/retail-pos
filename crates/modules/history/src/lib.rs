//! Модуль `history` (ADR-0135): «История» в разделах «Продажи», «Склад», «Финансы», «Персонал», «Настройки».
//! Только чтение: записи журнала `audit_log` пишут сами модули, здесь они раскладываются по подразделам и операциям
//! ([`sql`]), а названия, подписи и значения собираются словами на языке запроса ([`words`], [`values`]).

mod module;
mod routes;
pub mod services;
mod sql;
mod values;
mod words;

use platform::Routes;

pub use module::MANIFEST;

pub fn routes() -> Routes {
    routes::routes()
}
