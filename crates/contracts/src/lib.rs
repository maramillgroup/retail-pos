//! Общие контракты сервера и клиентов (ТЗ 3.8): коды прав, меню, запросы и ответы API.
//! Логики здесь нет.

pub mod api;
pub mod menu;
pub mod permissions;

pub use permissions::{Grant, MATRIX, Permission, PermissionDef, RoleCode};
