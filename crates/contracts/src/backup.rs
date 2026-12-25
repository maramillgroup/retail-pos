//! Резервные копии данных магазина (ТЗ §9.9 «Связь и копии»; ADR-0068).

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::api::Confirmation;

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct BackupView {
    pub id: Uuid,
    /// `nightly` — ночная, `manual` — «Скачать копию сейчас», `uploaded` — загружена из файла, `before_restore` —
    /// сделана перед восстановлением.
    pub kind: String,
    #[ts(type = "number")]
    pub size_bytes: i64,
    /// На какой момент данные.
    pub data_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct BackupList {
    pub items: Vec<BackupView>,
    /// Сколько дней хранятся копии.
    pub keep_days: i32,
}

/// Компьютер, который мешает восстановлению.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct BackupBlocker {
    pub computer: String,
    /// `shift` — смена не закрыта, `unsent` — данные ещё не отправлены, `silent` — нет связи (владелец может обойти).
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct BackupConfirm {
    pub confirmation: Option<Confirmation>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RestoreInput {
    pub confirmation: Option<Confirmation>,
    /// Восстановить, хотя с компьютером нет связи: неотправленное с него останется в отдельном файле на нём.
    #[serde(default)]
    pub skip_silent: bool,
}

/// Запрос компьютера к серверу учёта от имени вошедшего сотрудника; PIN-код или бейдж проверяет сервер.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OnBehalf<T> {
    pub user_id: Uuid,
    /// На компьютере включена «Проверка без PIN-кодов» (ADR-0079); рабочий сервер этого не учитывает.
    #[serde(default)]
    pub pin_free: bool,
    pub input: T,
}
