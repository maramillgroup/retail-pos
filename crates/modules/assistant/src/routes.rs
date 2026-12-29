//! Маршруты `/api/v1/assistant`. `/relay/*` — для сервера ПК: он обращается к ИИ только через сервер учёта.

use axum::body::Bytes;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::{Extension, Json};
use contracts::Permission;
use contracts::assistant::{
    AiDialogEdit, AiDialogRow, AiDialogView, AiFile, AiLinks, AiMessageInput, AiRating, AssistantBudget,
    AssistantSettings, AssistantSettingsView, AssistantState, KbArticle, KbArticleInput, KbList, KbVote, NewAiDialog,
    NewTicket, SpeechText, SupportMessage, TicketFilter, TicketList, TicketReply, TicketView,
};
use platform::{Access, AppResult, AppState, Ctx, Routes};
use serde::Deserialize;
use uuid::Uuid;

use crate::gate::{Answer, Assistant};
use crate::llm::{Ask, Reply};
use crate::{chat, kb, links, settings, tickets};

/// Фото накладной (до 10 по 2 МБ) в base64 вместе с диалогом.
const RELAY_BYTES: usize = 40 * 1024 * 1024;

const CHAT: Access = Access::Permission(Permission::AiChat);
const KB_EDIT: Access = Access::Permission(Permission::AiKbEdit);
const TICKETS: Access = Access::Permission(Permission::AiTicketsAll);
const SETTINGS: Access = Access::Permission(Permission::SettingsAssistant);

pub fn routes() -> Routes {
    Routes::new()
        .get("/state", CHAT, state)
        .get("/dialogs", CHAT, dialogs)
        .post("/dialogs", CHAT, new_dialog)
        .get("/dialogs/{id}", CHAT, dialog)
        .post("/dialogs/{id}", CHAT, edit_dialog)
        .post("/dialogs/{id}/delete", CHAT, delete_dialog)
        .post("/dialogs/{id}/messages", CHAT, send)
        .post("/messages/{id}/rating", CHAT, rate)
        .post("/speech", CHAT, speech)
        // Вложения нужны и в диалоге, и в обращении — у этих прав разные роли.
        .post("/files", Access::Session, upload)
        // Инструкции по программе открыты каждому вошедшему.
        .get("/kb", Access::Session, kb_list)
        .post("/kb", KB_EDIT, kb_new)
        .get("/kb/{key}", Access::Session, kb_article)
        .post("/kb/{key}", KB_EDIT, kb_save)
        .post("/kb/{key}/delete", KB_EDIT, kb_delete)
        .post("/kb/{key}/vote", Access::Session, kb_vote)
        .get("/tickets", TICKETS, ticket_list)
        .post("/tickets", TICKETS, ticket_new)
        .get("/tickets/{id}", TICKETS, ticket)
        .post("/tickets/{id}/messages", TICKETS, ticket_reply)
        .get("/settings", SETTINGS, settings_view)
        .post("/settings", SETTINGS, settings_save)
        .get("/links", SETTINGS, link_list)
        .post("/links/{id}/revoke", SETTINGS, link_revoke)
        .post_large("/relay/ask", Access::Device, RELAY_BYTES, relay_ask)
        .post("/relay/speech", Access::Device, relay_speech)
        .get("/relay/budget", Access::Device, relay_budget)
        .get("/relay/support", Access::Device, relay_support)
}

#[derive(Deserialize)]
struct Search {
    q: Option<String>,
}

async fn state(
    State(s): State<AppState>,
    Extension(a): Extension<Assistant>,
    ctx: Ctx,
) -> AppResult<Json<AssistantState>> {
    Ok(Json(chat::state(&s, &a, &ctx).await?))
}

async fn dialogs(State(s): State<AppState>, ctx: Ctx, Query(q): Query<Search>) -> AppResult<Json<Vec<AiDialogRow>>> {
    Ok(Json(chat::list(&s.db, &ctx, q.q.as_deref()).await?))
}

async fn new_dialog(State(s): State<AppState>, ctx: Ctx, Json(b): Json<NewAiDialog>) -> AppResult<Json<AiDialogView>> {
    Ok(Json(chat::create(&s.db, &ctx, &b.kind).await?))
}

async fn dialog(State(s): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<Json<AiDialogView>> {
    Ok(Json(chat::view(&s.db, &ctx, id).await?))
}

async fn edit_dialog(
    State(s): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<AiDialogEdit>,
) -> AppResult<StatusCode> {
    chat::edit(&s.db, &ctx, id, &b).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn delete_dialog(State(s): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<StatusCode> {
    chat::delete(&s.db, &ctx, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn send(
    State(s): State<AppState>,
    Extension(a): Extension<Assistant>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<AiMessageInput>,
) -> AppResult<Json<AiDialogView>> {
    Ok(Json(chat::send(&s, &a, &ctx, id, &b).await?))
}

async fn rate(
    State(s): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<AiRating>,
) -> AppResult<StatusCode> {
    chat::rate(&s.db, &ctx, id, b.rating).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn speech(
    State(s): State<AppState>,
    Extension(a): Extension<Assistant>,
    ctx: Ctx,
    wav: Bytes,
) -> AppResult<Json<SpeechText>> {
    let text = chat::speech(&s, &a, &ctx, &wav).await?;
    Ok(Json(SpeechText { text }))
}

async fn upload(
    State(s): State<AppState>,
    ctx: Ctx,
    Query(q): Query<Search>,
    headers: HeaderMap,
    bytes: Bytes,
) -> AppResult<Json<AiFile>> {
    let mime = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();
    let (id, mime) = module_core::files::upload_attachment(&s.db, &s.files, &ctx, mime, bytes).await?;
    let name = q.q.unwrap_or_default().chars().take(120).collect();
    Ok(Json(AiFile { id, name, mime }))
}

async fn kb_list(State(s): State<AppState>, ctx: Ctx, Query(q): Query<Search>) -> AppResult<Json<KbList>> {
    Ok(Json(kb::list(&s.db, &ctx, q.q.as_deref()).await?))
}

async fn kb_article(State(s): State<AppState>, ctx: Ctx, Path(key): Path<String>) -> AppResult<Json<KbArticle>> {
    Ok(Json(kb::article(&s.db, &ctx, &key).await?))
}

async fn kb_new(State(s): State<AppState>, ctx: Ctx, Json(b): Json<KbArticleInput>) -> AppResult<Json<KbArticle>> {
    let key = kb::save(&s.db, &ctx, None, &b).await?;
    Ok(Json(kb::article(&s.db, &ctx, &key).await?))
}

async fn kb_save(
    State(s): State<AppState>,
    ctx: Ctx,
    Path(key): Path<String>,
    Json(b): Json<KbArticleInput>,
) -> AppResult<Json<KbArticle>> {
    let key = kb::save(&s.db, &ctx, Some(&key), &b).await?;
    Ok(Json(kb::article(&s.db, &ctx, &key).await?))
}

async fn kb_delete(State(s): State<AppState>, ctx: Ctx, Path(key): Path<String>) -> AppResult<StatusCode> {
    kb::remove(&s.db, &ctx, &key).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn kb_vote(
    State(s): State<AppState>,
    ctx: Ctx,
    Path(key): Path<String>,
    Json(b): Json<KbVote>,
) -> AppResult<StatusCode> {
    kb::vote(&s.db, &ctx, &key, b.helpful).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn ticket_list(
    State(s): State<AppState>,
    ctx: Ctx,
    Query(f): Query<TicketFilter>,
) -> AppResult<Json<TicketList>> {
    Ok(Json(tickets::list(&s.db, &ctx, &f).await?))
}

async fn ticket_new(State(s): State<AppState>, ctx: Ctx, Json(b): Json<NewTicket>) -> AppResult<Json<TicketView>> {
    Ok(Json(tickets::create(&s.db, &ctx, &b).await?))
}

async fn ticket(State(s): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<Json<TicketView>> {
    Ok(Json(tickets::view(&s.db, &ctx, id).await?))
}

async fn ticket_reply(
    State(s): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<TicketReply>,
) -> AppResult<Json<TicketView>> {
    Ok(Json(tickets::reply(&s.db, &ctx, id, &b).await?))
}

async fn settings_view(
    State(s): State<AppState>,
    Extension(a): Extension<Assistant>,
    ctx: Ctx,
) -> AppResult<Json<AssistantSettingsView>> {
    Ok(Json(settings::view(&s.db, a.gate.as_ref(), &ctx).await?))
}

async fn settings_save(State(s): State<AppState>, ctx: Ctx, Json(b): Json<AssistantSettings>) -> AppResult<StatusCode> {
    settings::save(&s.db, &ctx, &b).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn link_list(
    State(s): State<AppState>,
    here: Option<Extension<links::Here>>,
    ctx: Ctx,
    headers: HeaderMap,
) -> AppResult<Json<AiLinks>> {
    Ok(Json(links::list(&s.db, &ctx, &headers, here.is_some()).await?))
}

async fn link_revoke(State(s): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<StatusCode> {
    links::revoke(&s.db, &ctx, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn relay_ask(
    State(s): State<AppState>,
    Extension(a): Extension<Assistant>,
    ctx: Ctx,
    Json(b): Json<Ask>,
) -> AppResult<Json<Answer<Reply>>> {
    Ok(Json(a.gate.ask(&s.db, ctx.tenant_id, &b).await?))
}

async fn relay_speech(
    State(s): State<AppState>,
    Extension(a): Extension<Assistant>,
    ctx: Ctx,
    wav: Bytes,
) -> AppResult<Json<Answer<String>>> {
    Ok(Json(a.gate.speech(&s.db, ctx.tenant_id, &wav).await?))
}

async fn relay_budget(
    State(s): State<AppState>,
    Extension(a): Extension<Assistant>,
    ctx: Ctx,
) -> AppResult<Json<Option<AssistantBudget>>> {
    Ok(Json(a.gate.budget(&s.db, ctx.tenant_id).await?))
}

#[derive(Deserialize)]
struct Since {
    since: Option<Uuid>,
}

async fn relay_support(
    State(s): State<AppState>,
    Extension(a): Extension<Assistant>,
    ctx: Ctx,
    Query(q): Query<Since>,
) -> AppResult<Json<Vec<SupportMessage>>> {
    Ok(Json(a.gate.support(&s.db, ctx.tenant_id, q.since).await?))
}
