//! Общие контракты сервера и клиентов (ТЗ 3.8): коды прав, меню, запросы и ответы API.
//! Логики здесь нет, кроме записи номеров («2‑48»), общей для всех модулей.

pub mod analytics;
pub mod api;
pub mod assistant;
pub mod backup;
pub mod catalog;
pub mod customers;
pub mod discounts;
pub mod events;
pub mod history;
pub mod inventory;
mod many;
pub mod menu;
pub mod money;
pub mod notify;
pub mod numbering;
pub mod orders;
pub mod permissions;
pub mod pos;
pub mod promos;
pub mod search;
pub mod staff;
pub mod stock;
pub mod sync;

pub use many::Many;
pub use permissions::{Grant, MATRIX, Permission, PermissionDef, RoleCode};
