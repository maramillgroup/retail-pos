//! HTTP-маршруты `/api/v1/stock`. У каждого — право из матрицы 5.2 (ТЗ 12.2); маршруты по видам
//! документов раздельные, чтобы право было видно в объявлении маршрута.

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use contracts::Permission;
use contracts::stock::{DocumentInput, DocumentSummary, DocumentView, NewProductInput, PostRequest, UnpostRequest};
use platform::{Access, AppResult, AppState, Ctx, Routes};
use uuid::Uuid;

use crate::services::{DocType, drafts, posting};

const VIEW: Access = Access::Permission(Permission::StockProductsView);

pub fn routes() -> Routes {
    let mut r = Routes::new()
        .get("/documents/{id}", VIEW, get_document)
        .post(
            "/documents/{id}/unpost",
            Access::Permission(Permission::StockUnpost),
            unpost,
        )
        .post(
            "/receipts/{id}/products",
            Access::Permission(Permission::StockReceiptDraft),
            add_new_product,
        );
    for (path, t) in [
        ("receipts", DocType::Receipt),
        ("writeoffs", DocType::Writeoff),
        ("revaluations", DocType::Revalue),
    ] {
        let draft = Access::Permission(t.draft_permission());
        let post = Access::Permission(t.post_permission());
        r = r
            .get(&format!("/{path}"), VIEW, move |s: State<AppState>, c: Ctx| {
                list(s, c, t)
            })
            .post(
                &format!("/{path}"),
                draft,
                move |s: State<AppState>, c: Ctx, b: Json<DocumentInput>| create(s, c, t, b),
            )
            .post(
                &format!("/{path}/{{id}}"),
                draft,
                move |s: State<AppState>, c: Ctx, p: Path<Uuid>, b: Json<DocumentInput>| save(s, c, t, p, b),
            )
            .post(
                &format!("/{path}/{{id}}/delete"),
                draft,
                move |s: State<AppState>, c: Ctx, p: Path<Uuid>| delete(s, c, t, p),
            )
            .post(
                &format!("/{path}/{{id}}/post"),
                post,
                move |s: State<AppState>, c: Ctx, p: Path<Uuid>, b: Json<PostRequest>| post_doc(s, c, t, p, b),
            );
    }
    r
}

async fn list(State(s): State<AppState>, ctx: Ctx, t: DocType) -> AppResult<Json<Vec<DocumentSummary>>> {
    Ok(Json(drafts::list(&s.db, &ctx, t).await?))
}

async fn get_document(State(s): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<Json<DocumentView>> {
    Ok(Json(drafts::view(&s.db, &ctx, id).await?))
}

async fn create(
    State(s): State<AppState>,
    ctx: Ctx,
    t: DocType,
    Json(b): Json<DocumentInput>,
) -> AppResult<Json<DocumentView>> {
    Ok(Json(drafts::create(&s.db, &ctx, t, &b).await?))
}

async fn save(
    State(s): State<AppState>,
    ctx: Ctx,
    t: DocType,
    Path(id): Path<Uuid>,
    Json(b): Json<DocumentInput>,
) -> AppResult<Json<DocumentView>> {
    Ok(Json(drafts::save(&s.db, &ctx, t, id, &b).await?))
}

async fn add_new_product(
    State(s): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<NewProductInput>,
) -> AppResult<Json<DocumentView>> {
    Ok(Json(drafts::add_new_product(&s.db, &ctx, id, &b).await?))
}

async fn delete(State(s): State<AppState>, ctx: Ctx, t: DocType, Path(id): Path<Uuid>) -> AppResult<StatusCode> {
    drafts::delete(&s.db, &ctx, t, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn post_doc(
    State(s): State<AppState>,
    ctx: Ctx,
    t: DocType,
    Path(id): Path<Uuid>,
    Json(b): Json<PostRequest>,
) -> AppResult<Json<DocumentView>> {
    Ok(Json(posting::post(&s.db, &ctx, t, id, &b).await?))
}

async fn unpost(
    State(s): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<UnpostRequest>,
) -> AppResult<Json<DocumentView>> {
    Ok(Json(posting::unpost(&s.db, &ctx, id, &b).await?))
}
