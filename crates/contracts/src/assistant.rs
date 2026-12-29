//! Помощник (ТЗ §9.8; ADR-0069): диалоги, база знаний, обращения, настройки — `/api/v1/assistant`.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::Many;

/// Состояние раздела для вошедшего сотрудника.
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AssistantState {
    /// Помощник подключён (ключ есть на сервере учёта) и сервер отвечает.
    pub ready: bool,
    /// Нет связи с сервером учёта.
    pub offline: bool,
    /// Голосовой ввод подключён.
    pub speech: bool,
    pub first_name: String,
    /// Вопросов сегодня и предел на сотрудника; у владельца предела нет.
    pub used_today: i32,
    pub limit_today: Option<i32>,
    /// Месячный предел магазина исчерпан.
    pub month_over: bool,
    /// Можно поручить черновик прихода (право и настройка).
    pub can_receipt: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AiDialogRow {
    pub id: Uuid,
    pub title: String,
    pub kind: String,
    pub pinned: bool,
    /// Последнее сообщение.
    pub at: String,
    /// Чужой диалог (право «видеть диалоги сотрудников») — имя сотрудника.
    pub author: Option<String>,
}

/// Файл, приложенный к сообщению.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AiFile {
    pub id: Uuid,
    pub name: String,
    pub mime: String,
}

/// Карточка черновика в ответе: «Приход № 14 · Черновик».
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AiCard {
    /// `receipt` / `writeoff`.
    pub kind: String,
    pub id: Uuid,
    pub title: String,
    /// Подробности через « · »: поставщик, товаров, пар, сумма.
    pub details: Vec<String>,
}

/// «Источник: Склад › Товары ›» — раздел программы, из которого взяты данные ответа.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AiSource {
    /// `products`, `product`, `receipts`, `writeoffs`, `revaluations`, `checks`, `shifts`, `suppliers`, `article`.
    pub kind: String,
    /// Id товара или код статьи.
    pub id: Option<String>,
    pub title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AiMessageView {
    pub id: Uuid,
    /// `user` / `assistant`.
    pub role: String,
    /// `pending` — Помощник думает, `done`, `failed` — ответа нет, текст объясняет почему.
    pub state: String,
    pub text: String,
    pub files: Vec<AiFile>,
    pub cards: Vec<AiCard>,
    pub sources: Vec<AiSource>,
    /// Варианты ответа — кнопками.
    pub options: Vec<String>,
    pub rating: Option<i16>,
    pub at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AiDialogView {
    pub id: Uuid,
    pub title: String,
    pub kind: String,
    pub pinned: bool,
    /// Свой диалог — можно писать.
    pub mine: bool,
    pub author: String,
    pub messages: Vec<AiMessageView>,
}

/// Новый диалог: `chat` или `receipt` («+ Новый приход» по фото).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NewAiDialog {
    pub kind: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AiMessageInput {
    pub text: String,
    #[serde(default)]
    pub files: Vec<AiFile>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AiDialogEdit {
    pub title: Option<String>,
    pub pinned: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AiRating {
    /// 1 — помог, -1 — нет, пусто — снять оценку.
    pub rating: Option<i16>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SpeechText {
    pub text: String,
}

/// Статья в списке базы знаний.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct KbRow {
    /// Код статьи программы или id статьи магазина.
    pub key: String,
    pub section: String,
    pub title: String,
    /// Первая строка статьи.
    pub lead: String,
    /// Статью написал или изменил магазин.
    pub own: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct KbSection {
    /// `start`, `sales`, `stock`, `money`, `staff`, `settings`, `kkm`, `news`.
    pub code: String,
    pub title: String,
    pub sub: String,
    pub count: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct KbList {
    pub sections: Vec<KbSection>,
    pub articles: Vec<KbRow>,
    /// Право «добавлять и менять статьи».
    pub can_edit: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct KbArticle {
    pub key: String,
    pub section: String,
    pub section_title: String,
    pub title: String,
    pub body_md: String,
    pub video_url: Option<String>,
    /// Изменена магазином — дата; у статьи программы пусто.
    pub updated_at: Option<String>,
    pub minutes: i32,
    pub own: bool,
    /// Своя версия статьи программы — можно вернуть исходную.
    pub restorable: bool,
    pub can_edit: bool,
    pub my_vote: Option<bool>,
    pub helpful_yes: i32,
    pub helpful_no: i32,
    /// Следующая статья раздела.
    pub next: Option<KbRow>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct KbArticleInput {
    pub section: String,
    pub title: String,
    pub body_md: String,
    pub video_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct KbVote {
    pub helpful: Option<bool>,
}

/// Фильтры списка обращений; пусто — без фильтра.
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TicketFilter {
    #[serde(default)]
    #[ts(type = "string | null")]
    pub kind: Many<String>,
    #[serde(default)]
    #[ts(type = "string | null")]
    pub status: Many<String>,
    #[serde(default)]
    #[ts(type = "string | null")]
    pub author_id: Many<Uuid>,
    pub q: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TicketRow {
    pub id: Uuid,
    pub number: i32,
    /// `question` / `bug` / `idea`.
    pub kind: String,
    /// `new` / `in_progress` / `planned` / `resolved`.
    pub status: String,
    pub subject: String,
    pub author: String,
    pub updated_at: String,
    /// Последним ответила поддержка.
    pub answered: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TicketList {
    pub rows: Vec<TicketRow>,
    pub count: i32,
    pub authors: Vec<crate::stock::PersonRef>,
    /// Видны обращения всех сотрудников.
    pub all: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TicketMessageView {
    pub id: Uuid,
    /// `user` / `support`.
    pub author: String,
    pub name: String,
    pub body: String,
    pub files: Vec<AiFile>,
    /// Поддержка сменила статус.
    pub status: Option<String>,
    pub at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TicketView {
    pub row: TicketRow,
    pub app_version: String,
    /// Приложенные технические данные: «Экран: Склад › Приход».
    pub device_info: Vec<String>,
    pub messages: Vec<TicketMessageView>,
}

/// Новое обращение; тема — из первой фразы.
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NewTicket {
    pub kind: String,
    pub body: String,
    #[serde(default)]
    pub files: Vec<Uuid>,
    /// Технические данные — только с согласия сотрудника.
    pub app_version: Option<String>,
    pub screen: Option<String>,
    pub platform: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TicketReply {
    pub body: String,
    #[serde(default)]
    pub files: Vec<Uuid>,
}

/// «Настройки › Помощник» (ТЗ 9.9).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AssistantSettings {
    /// Вопросов на сотрудника в день.
    pub limit_per_user_day: i32,
    /// `block` — сообщить и остановить, `ask_owner` — ещё и уведомить владельца.
    pub on_limit: String,
    /// Уведомить владельца, когда потрачено столько процентов месячного предела.
    pub notify_at_pct: i32,
    pub drafts_enabled: bool,
    /// Отвечать на вопросы о данных магазина; нет — только о работе в программе.
    pub data_enabled: bool,
    /// `app` — как в программе, `ru`, `kk`.
    pub answer_lang: String,
    /// Дней хранения диалогов: 30, 90, 365; 0 — бессрочно.
    pub dialog_retention_days: i32,
}

impl Default for AssistantSettings {
    fn default() -> Self {
        AssistantSettings {
            limit_per_user_day: 50,
            on_limit: "block".into(),
            notify_at_pct: 80,
            drafts_enabled: true,
            data_enabled: true,
            answer_lang: "app".into(),
            dialog_retention_days: 365,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AssistantSettingsView {
    pub settings: AssistantSettings,
    /// Расход этого месяца и предел магазина в центах; нет связи с сервером учёта — пусто.
    pub budget: Option<AssistantBudget>,
    /// Вопросов сотрудников за месяц.
    pub requests: i32,
}

/// Свой ИИ владельца (ADR-0130): адрес для подключения и что уже подключено.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AiLinks {
    /// Ответил сервер учёта; нет — связи с ним нет, и список пуст.
    pub online: bool,
    /// Адрес, который вставляют в свой ИИ; пусто — подключения на сервере выключены.
    pub url: Option<String>,
    pub links: Vec<AiLink>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AiLink {
    pub id: Uuid,
    /// «Claude», «ChatGPT».
    pub service: String,
    pub created_at: String,
    pub last_used_at: Option<String>,
}

/// Расход магазина на Помощника за месяц — ведёт сервер учёта.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AssistantBudget {
    pub ready: bool,
    pub speech: bool,
    pub spent_cents: i32,
    pub limit_cents: i32,
}

/// Ответ поддержки, который ПК забирает с сервера учёта.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SupportMessage {
    pub id: Uuid,
    pub ticket_id: Uuid,
    pub body: String,
    pub status: Option<String>,
    pub created_at: String,
}
