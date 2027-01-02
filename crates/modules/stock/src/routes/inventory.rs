//! Инвентаризация (ТЗ §7.1–7.3, §9.4; ADR-0052). Считать — `stock.inventory.count`; начать, сверить, провести,
//! отменить и решать «На проверке» — `stock.inventory.post`.

use axum::Json;
use axum::extract::{Path, Query, State};
use contracts::Permission;
use contracts::inventory::{
    InventoryAdd, InventoryBlock, InventoryClear, InventoryFilter, InventoryFound, InventoryList, InventoryPlaceInput,
    InventoryPost, InventoryRecount, InventoryRegrade, InventoryRelease, InventoryRestart, InventoryReviewConfirm,
    InventoryReviewList, InventoryScan, InventorySheetRow, InventorySku, InventoryStart, InventoryView,
};
use contracts::stock::PostRequest;
use platform::{Access, AppResult, AppState, Ctx, Routes};
use serde::Deserialize;
use uuid::Uuid;

use crate::services::AnywayQuery;
use crate::services::inventory as s;

type View = AppResult<Json<InventoryView>>;

pub fn add(r: Routes) -> Routes {
    let count = Access::Permission(Permission::StockInventoryCount);
    let post = Access::Permission(Permission::StockInventoryPost);
    r.get("/inventories", count, list)
        .post("/inventories", post, create)
        .get("/inventories/goods", count, goods)
        .get("/inventories/can-start", post, can_start)
        .get("/inventories/{id}", count, view)
        .get("/inventories/{id}/sheet", count, sheet)
        .get("/inventories/{id}/act", post, act)
        .post("/inventories/{id}/counter", count, counter)
        .post("/inventories/{id}/place", count, place)
        .post("/inventories/{id}/clear", count, clear)
        .post("/inventories/{id}/release", post, release)
        .post("/inventories/{id}/scan", count, scan)
        .post("/inventories/{id}/add", count, add_goods)
        .post("/inventories/{id}/remove", count, remove)
        .post("/inventories/{id}/undo", count, undo)
        .post("/inventories/{id}/done", count, done)
        .post("/inventories/{id}/start", post, start)
        .post("/inventories/{id}/cancel", post, cancel)
        .post("/inventories/{id}/delete", post, delete)
        .post("/inventories/{id}/finish", post, finish)
        .post("/inventories/{id}/recount", post, recount)
        .post("/inventories/{id}/regrade", post, regrade)
        .post("/inventories/{id}/post", post, post_doc)
        .get("/inventory-reviews", post, reviews)
        .post("/inventory-reviews/confirm", post, confirm_reviews)
        .post("/inventory-reviews/reject", post, reject_reviews)
}

async fn list(State(a): State<AppState>, ctx: Ctx, Query(f): Query<InventoryFilter>) -> AppResult<Json<InventoryList>> {
    Ok(Json(s::list(&a.db, &ctx, &f).await?))
}

async fn create(State(a): State<AppState>, ctx: Ctx, Json(b): Json<InventoryStart>) -> View {
    Ok(Json(s::create(&a.db, &ctx, &b).await?))
}

async fn view(State(a): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> View {
    Ok(Json(s::view(&a.db, &ctx, id).await?))
}

#[derive(Deserialize)]
struct StartQuery {
    kind: String,
    except: Option<Uuid>,
}

async fn can_start(
    State(a): State<AppState>,
    ctx: Ctx,
    Query(q): Query<StartQuery>,
) -> AppResult<Json<Option<InventoryBlock>>> {
    Ok(Json(s::can_start(&a.db, &ctx, &q.kind, q.except).await?))
}

#[derive(Deserialize)]
struct GoodsQuery {
    q: String,
}

async fn goods(
    State(a): State<AppState>,
    ctx: Ctx,
    Query(f): Query<GoodsQuery>,
) -> AppResult<Json<Vec<InventoryFound>>> {
    Ok(Json(s::goods(&a.db, &ctx, &f.q).await?))
}

async fn sheet(State(a): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<Json<Vec<InventorySheetRow>>> {
    Ok(Json(s::sheet(&a.db, &ctx, id).await?))
}

async fn act(State(a): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<Json<Vec<InventorySheetRow>>> {
    Ok(Json(s::act(&a.db, &ctx, id).await?))
}

async fn counter(State(a): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>, Json(b): Json<PostRequest>) -> View {
    Ok(Json(s::counter(&a.db, &ctx, id, b.confirmation.as_ref()).await?))
}

async fn place(State(a): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>, Json(b): Json<InventoryPlaceInput>) -> View {
    Ok(Json(s::place(&a.db, &ctx, id, b.location_id, b.keep).await?))
}

async fn clear(State(a): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>, Json(b): Json<InventoryClear>) -> View {
    Ok(Json(s::clear_places(&a.db, &ctx, id, &b.places).await?))
}

async fn release(State(a): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>, Json(b): Json<InventoryRelease>) -> View {
    Ok(Json(s::release(&a.db, &ctx, id, &b).await?))
}

async fn scan(State(a): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>, Json(b): Json<InventoryScan>) -> View {
    Ok(Json(s::scan(&a.db, &ctx, id, &b.code).await?))
}

async fn add_goods(State(a): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>, Json(b): Json<InventoryAdd>) -> View {
    Ok(Json(s::add(&a.db, &ctx, id, &b).await?))
}

async fn remove(State(a): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>, Json(b): Json<InventorySku>) -> View {
    Ok(Json(s::remove(&a.db, &ctx, id, b.sku_id, b.qty).await?))
}

async fn undo(State(a): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> View {
    Ok(Json(s::undo(&a.db, &ctx, id).await?))
}

async fn done(State(a): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> View {
    Ok(Json(s::done(&a.db, &ctx, id).await?))
}

async fn start(
    State(a): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Query(q): Query<AnywayQuery>,
    Json(b): Json<InventoryRestart>,
) -> View {
    Ok(Json(s::start(&a.db, &ctx, id, &b, q.anyway).await?))
}

async fn cancel(
    State(a): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Query(q): Query<AnywayQuery>,
    Json(b): Json<PostRequest>,
) -> View {
    Ok(Json(
        s::cancel(&a.db, &ctx, id, b.confirmation.as_ref(), q.anyway).await?,
    ))
}

async fn delete(
    State(a): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Query(q): Query<AnywayQuery>,
) -> AppResult<Json<()>> {
    s::delete(&a.db, &ctx, id, q.anyway).await?;
    Ok(Json(()))
}

async fn finish(State(a): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>, Query(q): Query<AnywayQuery>) -> View {
    Ok(Json(s::finish(&a.db, &ctx, id, q.anyway).await?))
}

async fn recount(
    State(a): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Query(q): Query<AnywayQuery>,
    Json(b): Json<InventoryRecount>,
) -> View {
    Ok(Json(s::recount(&a.db, &ctx, id, &b, q.anyway).await?))
}

async fn regrade(State(a): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>, Json(b): Json<InventoryRegrade>) -> View {
    Ok(Json(s::regrade(&a.db, &ctx, id, &b).await?))
}

async fn post_doc(
    State(a): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Query(q): Query<AnywayQuery>,
    Json(b): Json<InventoryPost>,
) -> View {
    Ok(Json(s::post(&a.db, &ctx, id, &b, q.anyway).await?))
}

async fn reviews(State(a): State<AppState>, ctx: Ctx) -> AppResult<Json<InventoryReviewList>> {
    Ok(Json(s::review_list(&a.db, &ctx).await?))
}

async fn reject_reviews(
    State(a): State<AppState>,
    ctx: Ctx,
    Json(b): Json<InventoryReviewConfirm>,
) -> AppResult<Json<InventoryReviewList>> {
    Ok(Json(s::reject_reviews(&a.db, &ctx, &b).await?))
}

async fn confirm_reviews(
    State(a): State<AppState>,
    ctx: Ctx,
    Json(b): Json<InventoryReviewConfirm>,
) -> AppResult<Json<InventoryReviewList>> {
    Ok(Json(s::confirm_reviews(&a.db, &ctx, &b).await?))
}
