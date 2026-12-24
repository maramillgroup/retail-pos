//! Обмен ПК с сервером учёта (ТЗ §3.3; ADR-0044 п. 1): база на ПК записывает каждое изменение строки в журнал в той же
//! транзакции; журнал уходит на сервер пакетами, сервер применяет строки как есть.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;
use uuid::Uuid;

/// Изменение одной строки: `upsert` — строка целиком, `delete` — только ключ.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncRow {
    pub seq: i64,
    pub tbl: String,
    pub op: String,
    pub pk: Value,
    pub row: Option<Value>,
}

/// Пакет изменений с ПК. `batch_id` — `client_uuid` пакета: повторная отправка того же пакета не применяется второй раз.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PushInput {
    pub batch_id: Uuid,
    pub rows: Vec<SyncRow>,
    /// Номер данных магазина, с которыми работает компьютер (ADR-0068).
    #[serde(default)]
    pub epoch: Option<Uuid>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PushResult {
    pub applied: i32,
    /// Пакет уже был принят раньше — ничего не применено.
    pub duplicate: bool,
}

/// Начальная копия данных магазина для базы ПК.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Snapshot {
    pub tenant_id: Uuid,
    pub device_id: Uuid,
    pub tables: Vec<SnapshotTable>,
    #[serde(default)]
    pub epoch: Option<Uuid>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SnapshotTable {
    pub name: String,
    pub rows: Vec<Value>,
}

/// ПК раз в несколько секунд сообщает о себе серверу учёта (ADR-0062).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PresenceInput {
    pub shift_open: bool,
    /// Номер полной инвентаризации, которая идёт на этом ПК.
    pub full_number: Option<i32>,
    /// Сколько изменений ждёт отправки.
    #[serde(default)]
    pub unsent: i64,
    #[serde(default)]
    pub epoch: Option<Uuid>,
}

/// Другой компьютер магазина — ответ сервера учёта.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Presence {
    pub device_id: Uuid,
    pub name: String,
    pub silent_secs: f64,
    pub shift_open: bool,
    pub full_number: Option<i32>,
}

/// Связать базу ПК с сервером: адрес сервера и токен этого компьютера (после регистрации).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct BootstrapInput {
    pub upstream: String,
    pub device_token: String,
}

/// Связь с сервером (индикатор в верхней полосе, ТЗ §3.3; замечание 313).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LocalStatus {
    /// База ПК связана с сервером (компьютер зарегистрирован).
    pub linked: bool,
    /// Последняя отправка или проверка связи прошла недавно.
    pub online: bool,
    /// Изменений ждёт отправки.
    #[ts(type = "number")]
    pub pending: i64,
    /// Связь потеряна с этого времени (RFC 3339) — «Нет связи · с ЧЧ:ММ».
    pub offline_since: Option<String>,
    pub last_ok_at: Option<String>,
    /// Номер данных: сменился — магазин восстановили из копии, программа просит войти заново.
    pub epoch: Option<String>,
    pub last_error: Option<String>,
}

/// «Имитация отсутствия связи» на этом компьютере (задача 442).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OfflineTest {
    /// Программа связана с сервером разработки; с рабочим сервером имитации нет.
    pub available: bool,
    pub on: bool,
}
