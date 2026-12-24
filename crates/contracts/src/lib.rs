//! Общие контракты сервера и клиентов (ТЗ 3.8): коды прав, меню, запросы и ответы API.
//! Логики здесь нет.

pub mod api;
pub mod catalog;
pub mod customers;
pub mod discounts;
pub mod events;
pub mod inventory;
pub mod menu;
pub mod notify;
pub mod orders;
pub mod permissions;
pub mod pos;
pub mod promos;
pub mod search;
pub mod staff;
pub mod stock;
pub mod sync;

pub use permissions::{Grant, MATRIX, Permission, PermissionDef, RoleCode};
