//! HTTP-маршруты `/api/v1/catalog`. У каждого — право из матрицы 5.2 (ТЗ 12.2).

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use contracts::Permission;
use contracts::catalog::{
    BarcodeLookup, LocationInput, LocationView, NewRack, NewZone, PlaceLabelsPrinted, ProductCard, References,
    Suggestions, SupplierInput, SupplierView, ZoneView,
};
use platform::{Access, AppResult, AppState, Ctx, Routes};
use uuid::Uuid;

use crate::services::{locations, products, references, suppliers};

const VIEW: Access = Access::Permission(Permission::StockProductsView);

pub fn routes() -> Routes {
    Routes::new()
        // Справочники магазина (единицы, категории, причины) нужны и без склада: аналитике, кассе, заказам, зарплате
        // (замечание 574).
        .get("/references", Access::Session, get_references)
        .get("/products/{id}", VIEW, get_product)
        .get("/barcodes/{code}", VIEW, get_barcode)
        .get("/suggestions", VIEW, get_suggestions)
        // Список поставщиков нужен и тем, кто только заводит черновик прихода.
        .get("/suppliers", VIEW, list_suppliers)
        .post(
            "/suppliers",
            Access::Permission(Permission::StockSuppliersManage),
            create_supplier,
        )
        .post(
            "/suppliers/{id}",
            Access::Permission(Permission::StockSuppliersManage),
            update_supplier,
        )
        .post(
            "/suppliers/{id}/delete",
            Access::Permission(Permission::StockSuppliersManage),
            delete_supplier,
        )
        .get("/locations", VIEW, list_locations)
        .post(
            "/locations/zones",
            Access::Permission(Permission::StockPlacesManage),
            create_zone,
        )
        .post(
            "/locations/racks",
            Access::Permission(Permission::StockPlacesManage),
            create_rack,
        )
        .post(
            "/locations",
            Access::Permission(Permission::StockPlacesManage),
            create_location,
        )
        .post(
            "/locations/labels-printed",
            Access::Permission(Permission::StockPlacesManage),
            place_labels_printed,
        )
        .post(
            "/locations/{id}",
            Access::Permission(Permission::StockPlacesManage),
            update_location,
        )
        .post(
            "/locations/{id}/disable",
            Access::Permission(Permission::StockPlacesManage),
            disable_location,
        )
}

async fn get_references(State(s): State<AppState>, ctx: Ctx) -> AppResult<Json<References>> {
    Ok(Json(references::load(&s.db, &ctx).await?))
}

async fn get_product(State(s): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<Json<ProductCard>> {
    Ok(Json(products::card(&s.db, &ctx, id).await?))
}

async fn get_suggestions(State(s): State<AppState>, ctx: Ctx) -> AppResult<Json<Suggestions>> {
    Ok(Json(products::suggestions(&s.db, &ctx).await?))
}

async fn get_barcode(State(s): State<AppState>, ctx: Ctx, Path(code): Path<String>) -> AppResult<Json<BarcodeLookup>> {
    Ok(Json(products::lookup(&s.db, &ctx, &code).await?))
}

async fn list_suppliers(State(s): State<AppState>, ctx: Ctx) -> AppResult<Json<Vec<SupplierView>>> {
    Ok(Json(suppliers::list(&s.db, &ctx).await?))
}

async fn create_supplier(
    State(s): State<AppState>,
    ctx: Ctx,
    Json(b): Json<SupplierInput>,
) -> AppResult<Json<SupplierView>> {
    Ok(Json(suppliers::create(&s.db, &ctx, &b).await?))
}

async fn update_supplier(
    State(s): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<SupplierInput>,
) -> AppResult<Json<SupplierView>> {
    Ok(Json(suppliers::update(&s.db, &ctx, id, &b).await?))
}

async fn delete_supplier(State(s): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<StatusCode> {
    suppliers::delete(&s.db, &ctx, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn create_location(
    State(s): State<AppState>,
    ctx: Ctx,
    Json(b): Json<LocationInput>,
) -> AppResult<Json<LocationView>> {
    Ok(Json(locations::create_location(&s.db, &ctx, &b).await?))
}

async fn update_location(
    State(s): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<LocationInput>,
) -> AppResult<StatusCode> {
    locations::update_location(&s.db, &ctx, id, &b).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn place_labels_printed(
    State(s): State<AppState>,
    ctx: Ctx,
    Json(b): Json<PlaceLabelsPrinted>,
) -> AppResult<StatusCode> {
    locations::labels_printed(&s.db, &ctx, &b).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn list_locations(State(s): State<AppState>, ctx: Ctx) -> AppResult<Json<Vec<ZoneView>>> {
    Ok(Json(locations::list(&s.db, &ctx).await?))
}

async fn create_zone(State(s): State<AppState>, ctx: Ctx, Json(b): Json<NewZone>) -> AppResult<Json<ZoneView>> {
    Ok(Json(locations::create_zone(&s.db, &ctx, &b).await?))
}

async fn create_rack(
    State(s): State<AppState>,
    ctx: Ctx,
    Json(b): Json<NewRack>,
) -> AppResult<Json<Vec<LocationView>>> {
    Ok(Json(locations::create_rack(&s.db, &ctx, &b).await?))
}

async fn disable_location(State(s): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<StatusCode> {
    locations::disable(&s.db, &ctx, id).await?;
    Ok(StatusCode::NO_CONTENT)
}
