//! HTTP-маршруты `/api/v1/stock`. У каждого — право из матрицы 5.2 (ТЗ 12.2); маршруты по видам
//! документов раздельные, чтобы право было видно в объявлении маршрута.

mod inventory;

use axum::Json;
use axum::body::Bytes;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use contracts::Permission;
use contracts::stock::{
    CheckedLines, DocumentFilter, DocumentInput, DocumentList, DocumentTotals, DocumentView, HistoryEntry,
    ImportApplyInput, ImportCheck, ImportCheckInput, ImportFile, LabelFields, LabelItem, LabelsPrinted, MarkupInput,
    MarkupView, NewProductInput, PlaceFilter, PlaceGoods, PlaceList, PostRequest, ProductEditInput, ProductEvent,
    ProductFilter, ProductList, ProductScreen, ProductTotals, ProductsLocationInput, RevaluePrice, RevaluePriceInput,
    SelectionInput, SimilarInput, SimilarProduct, SizeLocationInput, SizeRange, StockProduct, SupplierFilter,
    SupplierList, UnpostCheck, UnpostRequest,
};
use platform::{Access, AppError, AppResult, AppState, Ctx, Routes};
use serde::Deserialize;
use uuid::Uuid;

use crate::services::{
    AnywayQuery, DeleteQuery, DocType, drafts, import, lookup, places, posting, product_card, products, similar,
    suppliers,
};

const VIEW: Access = Access::Permission(Permission::StockProductsView);

pub fn routes() -> Routes {
    let mut r = Routes::new()
        .get("/documents/{id}", VIEW, get_document)
        .get("/products", VIEW, search_products)
        .get("/catalog", VIEW, list_products)
        // Итоги выбранного и наценка — на сервере (ТЗ §12.2; замечание 227).
        .post("/catalog/totals", VIEW, products_totals)
        .post(
            "/calc/markup",
            Access::Permission(Permission::StockProductsViewCost),
            calc_markup,
        )
        .get("/products/{id}/card", VIEW, product_screen)
        .get("/products/{id}/history", VIEW, product_history)
        .post(
            "/products/{id}",
            Access::Permission(Permission::StockProductsEdit),
            product_edit,
        )
        .post(
            "/products/{id}/sizes/{sku}/location",
            Access::Permission(Permission::StockProductsEdit),
            size_location,
        )
        .post(
            "/products/location",
            Access::Permission(Permission::StockProductsEdit),
            products_location,
        )
        .get(
            "/size-range",
            Access::Permission(Permission::StockReceiptDraft),
            size_range,
        )
        .get("/suppliers", VIEW, list_suppliers)
        .get("/places", VIEW, list_places)
        .get("/places/{id}/goods", VIEW, place_goods)
        .get("/documents/{id}/history", VIEW, get_history)
        .get(
            "/documents/{id}/labels",
            Access::Permission(Permission::StockLabelsPrint),
            get_labels,
        )
        .post(
            "/documents/{id}/labels-printed",
            Access::Permission(Permission::StockLabelsPrint),
            labels_printed,
        )
        .get("/labels", Access::Permission(Permission::StockLabelsPrint), labels_of)
        // Поля этикеток — «Настройки › Печать» (ADR-0049): читает окно печати, меняет право «Компания».
        .get("/label-settings", Access::Session, label_fields)
        .post(
            "/label-settings",
            Access::Permission(Permission::SettingsCompany),
            save_label_fields,
        )
        .get(
            "/documents/{id}/unpost-check",
            Access::Permission(Permission::StockUnpost),
            unpost_check,
        )
        .post(
            "/documents/{id}/unpost",
            Access::Permission(Permission::StockUnpost),
            unpost,
        )
        .post(
            "/revaluations/price",
            Access::Permission(Permission::StockRevalueDraft),
            revalue_price,
        )
        // Загрузка прихода из Excel (ADR-0028): файл → проверка строк → строки в черновик.
        .post(
            "/receipts/{id}/import/file",
            Access::Permission(Permission::StockReceiptDraft),
            import_file,
        )
        .post(
            "/receipts/{id}/import/check",
            Access::Permission(Permission::StockReceiptDraft),
            import_check,
        )
        .post(
            "/receipts/{id}/import",
            Access::Permission(Permission::StockReceiptDraft),
            import_apply,
        )
        // Приход по фото накладной: сомнительные строки проверены (ADR-0069).
        .post(
            "/receipts/{id}/checked",
            Access::Permission(Permission::StockReceiptDraft),
            lines_checked,
        )
        // Товары с тем же заводским артикулом: добавить к найденному или создать новый (ADR-0083).
        .post(
            "/receipts/{id}/similar",
            Access::Permission(Permission::StockReceiptDraft),
            similar_products,
        )
        .post(
            "/receipts/{id}/products",
            Access::Permission(Permission::StockReceiptDraft),
            add_new_product,
        )
        .post(
            "/receipts/{id}/products/{product_id}",
            Access::Permission(Permission::StockReceiptDraft),
            replace_new_product,
        );
    for (path, t) in [
        ("receipts", DocType::Receipt),
        ("writeoffs", DocType::Writeoff),
        ("revaluations", DocType::Revalue),
    ] {
        let draft = Access::Permission(t.draft_permission());
        let post = Access::Permission(t.post_permission());
        r = r
            .get(
                &format!("/{path}"),
                VIEW,
                move |s: State<AppState>, c: Ctx, f: Query<DocumentFilter>| list(s, c, t, f),
            )
            .post(
                &format!("/{path}/totals"),
                VIEW,
                move |s: State<AppState>, c: Ctx, b: Json<SelectionInput>| doc_totals(s, c, t, b),
            )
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
                move |s: State<AppState>, c: Ctx, p: Path<Uuid>, q: Query<DeleteQuery>| delete(s, c, t, p, q),
            )
            .post(
                &format!("/{path}/{{id}}/post"),
                post,
                move |s: State<AppState>, c: Ctx, p: Path<Uuid>, q: Query<AnywayQuery>, b: Json<PostRequest>| {
                    post_doc(s, c, t, p, q, b)
                },
            );
    }
    inventory::add(r)
}

async fn lines_checked(
    State(s): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<CheckedLines>,
) -> AppResult<Json<DocumentView>> {
    Ok(Json(drafts::lines_checked(&s.db, &ctx, id, &b.sku_ids).await?))
}

/// Новая цена по проценту или процент по цене — расчёт и округление на сервере (ADR-0022 п. 3).
async fn revalue_price(
    State(s): State<AppState>,
    ctx: Ctx,
    Json(p): Json<RevaluePriceInput>,
) -> AppResult<Json<RevaluePrice>> {
    Ok(Json(drafts::revalue_price(&s.db, &ctx, &p).await?))
}

async fn doc_totals(
    State(s): State<AppState>,
    ctx: Ctx,
    t: DocType,
    Json(b): Json<SelectionInput>,
) -> AppResult<Json<DocumentTotals>> {
    Ok(Json(drafts::selection_totals(&s.db, &ctx, t, &b).await?))
}

async fn products_totals(
    State(s): State<AppState>,
    ctx: Ctx,
    Query(f): Query<ProductFilter>,
    Json(b): Json<SelectionInput>,
) -> AppResult<Json<ProductTotals>> {
    Ok(Json(products::selection_totals(&s.db, &ctx, &f, &b).await?))
}

async fn calc_markup(Json(b): Json<MarkupInput>) -> Json<MarkupView> {
    Json(drafts::markup(&b))
}

async fn list(
    State(s): State<AppState>,
    ctx: Ctx,
    t: DocType,
    Query(f): Query<DocumentFilter>,
) -> AppResult<Json<DocumentList>> {
    Ok(Json(drafts::list(&s.db, &ctx, t, &f).await?))
}

#[derive(Deserialize)]
struct SizeRangeQuery {
    category_id: Uuid,
    type_name: String,
}

async fn size_range(
    State(s): State<AppState>,
    ctx: Ctx,
    Query(q): Query<SizeRangeQuery>,
) -> AppResult<Json<Option<SizeRange>>> {
    Ok(Json(
        drafts::size_range(&s.db, &ctx, q.category_id, &q.type_name).await?,
    ))
}

async fn list_suppliers(
    State(s): State<AppState>,
    ctx: Ctx,
    Query(f): Query<SupplierFilter>,
) -> AppResult<Json<SupplierList>> {
    Ok(Json(suppliers::list(&s.db, &ctx, &f).await?))
}

/// Список товаров магазина с фильтрами и итогами (макет Products, ADR-0026).
async fn list_products(
    State(s): State<AppState>,
    ctx: Ctx,
    Query(f): Query<ProductFilter>,
) -> AppResult<Json<ProductList>> {
    Ok(Json(products::list(&s.db, &ctx, &f).await?))
}

#[derive(Deserialize)]
struct FileName {
    name: String,
}

/// Файл .xlsx или .csv телом запроса; имя — в адресе.
async fn import_file(
    State(s): State<AppState>,
    ctx: Ctx,
    Query(f): Query<FileName>,
    body: Bytes,
) -> AppResult<Json<ImportFile>> {
    Ok(Json(import::read_file(&s.db, &ctx, &f.name, &body).await?))
}

async fn import_check(
    State(s): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<ImportCheckInput>,
) -> AppResult<Json<ImportCheck>> {
    Ok(Json(import::check(&s.db, &ctx, Some(id), &b.rows).await?))
}

async fn similar_products(
    State(s): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<SimilarInput>,
) -> AppResult<Json<Vec<SimilarProduct>>> {
    Ok(Json(similar::find(&s.db, &ctx, id, &b).await?))
}

async fn import_apply(
    State(s): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<ImportApplyInput>,
) -> AppResult<Json<DocumentView>> {
    Ok(Json(import::apply(&s.db, &ctx, id, &b).await?))
}

/// Карточка товара для экрана (макет Product, ADR-0027).
async fn product_screen(State(s): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<Json<ProductScreen>> {
    Ok(Json(product_card::screen(&s.db, &ctx, id).await?))
}

async fn product_history(
    State(s): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
) -> AppResult<Json<Vec<ProductEvent>>> {
    Ok(Json(product_card::history(&s.db, &ctx, id).await?))
}

/// Правка карточки; смена цены — с PIN или бейджем (ADR-0027 п. 1).
async fn product_edit(
    State(s): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<ProductEditInput>,
) -> AppResult<Json<ProductScreen>> {
    Ok(Json(product_card::edit(&s.db, &ctx, id, &b).await?))
}

/// Место размера в таблице «Размеры» карточки (ADR-0036 п. 7).
async fn size_location(
    State(s): State<AppState>,
    ctx: Ctx,
    Path((id, sku)): Path<(Uuid, Uuid)>,
    Json(b): Json<SizeLocationInput>,
) -> AppResult<Json<ProductScreen>> {
    module_catalog::set_size_location(&s.db, &ctx, id, sku, b.location_id).await?;
    Ok(Json(product_card::screen(&s.db, &ctx, id).await?))
}

/// «Указать место» у выбранных в списке товаров — всем размерам (ADR-0036 п. 7).
async fn products_location(
    State(s): State<AppState>,
    ctx: Ctx,
    Json(b): Json<ProductsLocationInput>,
) -> AppResult<StatusCode> {
    module_catalog::set_products_location(&s.db, &ctx, &b.product_ids, b.location_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn list_places(State(s): State<AppState>, ctx: Ctx, Query(f): Query<PlaceFilter>) -> AppResult<Json<PlaceList>> {
    Ok(Json(places::list(&s.db, &ctx, &f).await?))
}

async fn place_goods(State(s): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<Json<Vec<PlaceGoods>>> {
    Ok(Json(places::goods(&s.db, &ctx, id).await?))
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

async fn replace_new_product(
    State(s): State<AppState>,
    ctx: Ctx,
    Path((id, product_id)): Path<(Uuid, Uuid)>,
    Json(b): Json<NewProductInput>,
) -> AppResult<Json<DocumentView>> {
    Ok(Json(
        drafts::replace_new_product(&s.db, &ctx, id, product_id, &b).await?,
    ))
}

async fn delete(
    State(s): State<AppState>,
    ctx: Ctx,
    t: DocType,
    Path(id): Path<Uuid>,
    Query(q): Query<DeleteQuery>,
) -> AppResult<StatusCode> {
    drafts::delete(&s.db, &ctx, t, id, &q).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn post_doc(
    State(s): State<AppState>,
    ctx: Ctx,
    t: DocType,
    Path(id): Path<Uuid>,
    Query(q): Query<AnywayQuery>,
    Json(b): Json<PostRequest>,
) -> AppResult<Json<DocumentView>> {
    Ok(Json(posting::post(&s.db, &ctx, t, id, &b, q.anyway).await?))
}

async fn unpost(
    State(s): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Query(q): Query<AnywayQuery>,
    Json(b): Json<UnpostRequest>,
) -> AppResult<Json<DocumentView>> {
    Ok(Json(posting::unpost(&s.db, &ctx, id, &b, q.anyway).await?))
}

#[derive(Deserialize)]
struct SearchQuery {
    q: String,
}

async fn search_products(
    State(s): State<AppState>,
    ctx: Ctx,
    Query(q): Query<SearchQuery>,
) -> AppResult<Json<Vec<StockProduct>>> {
    Ok(Json(lookup::search(&s.db, &ctx, &q.q).await?))
}

async fn unpost_check(State(s): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<Json<UnpostCheck>> {
    Ok(Json(posting::unpost_check(&s.db, &ctx, id).await?))
}

async fn get_history(State(s): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<Json<Vec<HistoryEntry>>> {
    Ok(Json(lookup::history(&s.db, &ctx, id).await?))
}

#[derive(Deserialize)]
struct LabelsQuery {
    /// Размеры через запятую.
    skus: String,
    /// `true` — этикеток по остатку размера (из «Товаров», замечание 22 к b1.3), иначе по одной.
    #[serde(default)]
    by_stock: bool,
}

/// Этикетки выбранных размеров без документа (макет LabelsFree).
async fn labels_of(
    State(s): State<AppState>,
    ctx: Ctx,
    Query(q): Query<LabelsQuery>,
) -> AppResult<Json<Vec<LabelItem>>> {
    let ids = q
        .skus
        .split(',')
        .filter(|x| !x.trim().is_empty())
        .map(|x| Uuid::parse_str(x.trim()).map_err(|_| AppError::Validation(i18n::tr("bad-size").into())))
        .collect::<AppResult<Vec<Uuid>>>()?;
    Ok(Json(lookup::labels_of(&s.db, &ctx, &ids, q.by_stock).await?))
}

async fn label_fields(State(s): State<AppState>, ctx: Ctx) -> AppResult<Json<Vec<LabelFields>>> {
    Ok(Json(lookup::label_fields(&s.db, &ctx).await?))
}

async fn save_label_fields(
    State(s): State<AppState>,
    ctx: Ctx,
    Json(b): Json<LabelFields>,
) -> AppResult<Json<Vec<LabelFields>>> {
    Ok(Json(lookup::save_label_fields(&s.db, &ctx, &b).await?))
}

async fn get_labels(State(s): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<Json<Vec<LabelItem>>> {
    Ok(Json(lookup::labels(&s.db, &ctx, id).await?))
}

async fn labels_printed(
    State(s): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<LabelsPrinted>,
) -> AppResult<StatusCode> {
    lookup::mark_labels_printed(&s.db, &ctx, id, &b).await?;
    Ok(StatusCode::NO_CONTENT)
}
