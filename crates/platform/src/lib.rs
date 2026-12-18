//! Платформа сервера (ТЗ 3.8): общее для всех модулей, без бизнес-правил.

pub mod config;
pub mod db;
pub mod error;
pub mod files;
pub mod http;
pub mod migrate;
pub mod module;
pub mod secret;
pub mod session;
pub mod telemetry;
pub mod text;

pub use db::Db;
pub use error::{AppError, AppResult};
pub use http::{Access, AppState, Authenticator, Ctx, DeviceCtx, Granted, RouteSpec, Routes};
