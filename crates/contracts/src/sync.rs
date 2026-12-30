//! Обмен ПК с сервером учёта (ТЗ §3.3; ADR-0044 п. 1): база на ПК записывает каждое изменение строки в журнал в той же
//! транзакции; журнал уходит на сервер пакетами, сервер применяет строки как есть.

use chrono::{DateTime, Utc};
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
    /// Операция на ПК (номер транзакции): строки одной операции сервер применяет вместе. Прежние ПК не присылают.
    #[serde(default)]
    pub tx: Option<i64>,
    /// Какие поля изменила правка: сервер соединяет их с правками других ПК. Пусто — строка целиком.
    #[serde(default)]
    pub cols: Option<Vec<String>>,
    /// Время правки по часам ПК.
    #[serde(default)]
    pub at: Option<DateTime<Utc>>,
}

/// Пакет изменений с ПК. `batch_id` — `client_uuid` пакета: повторная отправка того же пакета не применяется второй раз.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PushInput {
    pub batch_id: Uuid,
    pub rows: Vec<SyncRow>,
    /// Номер данных магазина, с которыми работает компьютер (ADR-0068).
    #[serde(default)]
    pub epoch: Option<Uuid>,
    /// Время отправки по часам ПК: сервер узнаёт, насколько они спешат или отстают.
    #[serde(default)]
    pub sent_at: Option<DateTime<Utc>>,
    /// До какого места ПК уже получил чужие изменения.
    #[serde(default)]
    pub pulled: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PushResult {
    pub applied: i32,
    /// Пакет уже был принят раньше — ничего не применено.
    pub duplicate: bool,
    /// Операции, которые сервер не смог применить: ПК откладывает их и повторяет, остальные уже приняты.
    #[serde(default)]
    pub failed: Vec<PushFailed>,
}

/// Операция ПК, не принятая сервером.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PushFailed {
    pub tx: i64,
    pub error: String,
}

/// Начальная копия данных магазина для базы ПК.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Snapshot {
    pub tenant_id: Uuid,
    pub device_id: Uuid,
    pub tables: Vec<SnapshotTable>,
    #[serde(default)]
    pub epoch: Option<Uuid>,
    /// С какого места забирать изменения дальше; прежний сервер их не выдаёт.
    #[serde(default)]
    pub cursor: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SnapshotTable {
    pub name: String,
    pub rows: Vec<Value>,
}

/// Чужая строка для ПК: `row` пуст — строку удалили.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PulledRow {
    pub tbl: String,
    pub pk: Value,
    pub row: Option<Value>,
}

/// Изменения магазина, сделанные не на этом ПК, после места `after`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Pull {
    pub rows: Vec<PulledRow>,
    pub cursor: i64,
    /// Есть ещё — забирать сразу.
    pub more: bool,
}

/// С какого места забирать изменения.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct PullQuery {
    pub after: i64,
    /// Номер данных магазина, с которыми работает компьютер (ADR-0068).
    #[serde(default)]
    pub epoch: Option<Uuid>,
}

/// Документ сейчас проведут, отменят или удалят на этом компьютере (ADR-0137).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClaimInput {
    pub document_id: Uuid,
    /// Сотрудник согласился продолжить без последних правок пропавшего компьютера.
    #[serde(default)]
    pub anyway: bool,
}

/// `wait` — последние правки другого компьютера ещё в пути: спросить снова через полсекунды.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Claimed {
    pub wait: bool,
}

/// «Продолжить здесь» программ до ADR-0137: забрать документ, начатый на другом ПК (вопрос 129).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TakeInput {
    pub document_id: Uuid,
    /// Кто забрал — для журнала действий (ADR-0135); прежние версии не называют.
    #[serde(default)]
    pub user_id: Option<Uuid>,
}

/// Компьютер просит у сервера учёта смену, открытую на другом (ADR-0082). Подтверждение уже проверено на нём.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HandOver {
    pub shift_id: Uuid,
    pub from_device: Uuid,
    pub user_id: Uuid,
    /// `pin`, `badge` или `none`.
    pub confirmed_by: String,
    pub cash_counted: i64,
}

/// Файлы, о содержимом которых ПК спрашивает сервер учёта; ответ — те, которых у него нет.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FilesInput {
    pub ids: Vec<Uuid>,
}

/// ПК раз в несколько секунд сообщает о себе серверу учёта (ADR-0062).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PresenceInput {
    pub shift_open: bool,
    /// Номер полной инвентаризации, которая идёт на этом ПК.
    pub full_number: Option<i32>,
    #[serde(default)]
    pub epoch: Option<Uuid>,
    /// Записей ещё не передано на сервер.
    #[serde(default)]
    pub pending: i64,
}

/// Другой компьютер магазина — ответ сервера учёта.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Presence {
    pub device_id: Uuid,
    pub name: String,
    pub silent_secs: f64,
    pub shift_open: bool,
    pub full_number: Option<i32>,
    #[serde(default)]
    pub pending: i64,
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
    /// Сервер старше программы: данные хранятся на компьютере и уйдут после обновления сервера (483а).
    pub server_old: bool,
    /// Включена «Проверка без PIN-кодов» (ADR-0079): окна не просят PIN-код.
    pub pin_free: bool,
}

/// Средства проверки: «Имитация отсутствия связи» на этом компьютере (задача 442).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OfflineTest {
    /// Программа связана с сервером разработки; с рабочим сервером имитации нет.
    pub available: bool,
    pub on: bool,
    /// «Проверка без PIN-кодов» (ADR-0079).
    pub pin_free: bool,
}
