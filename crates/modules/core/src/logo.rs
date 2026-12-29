//! «Настройки › Профиль компании»: логотип и запуск программы магазина (ТЗ §6.2 `stores.logo_file_id`; ADR-0089). Кадр собирает интерфейс и
//! загружает готовой картинкой; исходник хранится рядом, чтобы поправить кадр без повторной загрузки файла.

use contracts::api::{CompanyLogo, LogoCrop, NAME_FONTS, START_ANIMATIONS, StoreLook};
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::types::Json;
use sqlx::{PgConnection, Row};
use uuid::Uuid;

use crate::audit::{self, Action, Confirmed};
use crate::files;

pub async fn get(db: &Db, ctx: &Ctx) -> AppResult<CompanyLogo> {
    let store = ctx.device()?.store_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let r = sqlx::query("SELECT logo_file_id, logo_source_id, logo_crop FROM stores WHERE id = $1")
        .bind(store)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(AppError::NotFound)?;
    tx.commit().await?;
    Ok(CompanyLogo {
        logo_file_id: r.get("logo_file_id"),
        source_file_id: r.get("logo_source_id"),
        crop: r.get::<Option<Json<LogoCrop>>, _>("logo_crop").map(|c| c.0),
    })
}

/// Логотип и вид запуска магазина — каждому вошедшему: по ним компьютер обновляет свою копию.
pub async fn of_store(conn: &mut PgConnection, store: Uuid) -> AppResult<(Option<Uuid>, StoreLook)> {
    let r = sqlx::query("SELECT logo_file_id, start_animation, name_font FROM stores WHERE id = $1")
        .bind(store)
        .fetch_optional(conn)
        .await?
        .ok_or(AppError::NotFound)?;
    let look = StoreLook {
        animation: r.get("start_animation"),
        font: r.get("name_font"),
    };
    Ok((r.get("logo_file_id"), look))
}

pub async fn get_look(db: &Db, ctx: &Ctx) -> AppResult<StoreLook> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let (_, look) = of_store(&mut tx, ctx.device()?.store_id).await?;
    tx.commit().await?;
    Ok(look)
}

pub async fn save_look(db: &Db, ctx: &Ctx, input: &StoreLook) -> AppResult<StoreLook> {
    let by = ctx.user()?;
    let store = ctx.device()?.store_id;
    if !START_ANIMATIONS.contains(&input.animation.as_str()) || !NAME_FONTS.contains(&input.font.as_str()) {
        return Err(AppError::Validation(i18n::tr("start-look-invalid").into()));
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let changes = audit::changes(&of_store(&mut tx, store).await?.1, input)?;
    sqlx::query(
        "UPDATE stores SET start_animation = $2, name_font = $3, updated_at = now(), updated_by = $4,
                version = version + 1 WHERE id = $1",
    )
    .bind(store)
    .bind(&input.animation)
    .bind(&input.font)
    .bind(by)
    .execute(&mut *tx)
    .await?;
    if changes.is_empty() {
        return Ok(input.clone());
    }
    let diff = serde_json::json!({ "event": "look", "changes": changes });
    record(&mut tx, ctx, by, store, diff, i18n::tr("settings-start-look")).await?;
    tx.commit().await?;
    Ok(input.clone())
}

async fn record(
    conn: &mut PgConnection,
    ctx: &Ctx,
    by: Uuid,
    store: Uuid,
    diff: serde_json::Value,
    comment: &str,
) -> AppResult<()> {
    audit::record(
        conn,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: Some(by),
            device_id: ctx.device_id,
            entity: "stores",
            entity_id: store,
            action: Action::Update,
            confirmed_by: Confirmed::None,
            diff: Some(diff),
            comment: Some(comment),
        },
    )
    .await
}

fn crop_ok(c: &LogoCrop) -> bool {
    let color = c.background.strip_prefix('#');
    c.scale > 0
        && color.is_some_and(|v| v.len() == 6 && v.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
}

/// Без `logo_file_id` логотип убирается целиком.
pub async fn save(db: &Db, ctx: &Ctx, input: &CompanyLogo) -> AppResult<CompanyLogo> {
    let by = ctx.user()?;
    let store = ctx.device()?.store_id;
    let clean = if input.logo_file_id.is_some() {
        input.clone()
    } else {
        CompanyLogo::default()
    };
    let bad = || AppError::Validation(i18n::tr("logo-invalid").into());
    if !clean.crop.as_ref().is_none_or(crop_ok) {
        return Err(bad());
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    for id in [clean.logo_file_id, clean.source_file_id].into_iter().flatten() {
        if !files::is_image(&mut tx, id).await? {
            return Err(bad());
        }
    }
    let was = of_store(&mut tx, store).await?.0;
    sqlx::query(
        "UPDATE stores SET logo_file_id = $2, logo_source_id = $3, logo_crop = $4, updated_at = now(), updated_by = $5,
                version = version + 1 WHERE id = $1",
    )
    .bind(store)
    .bind(clean.logo_file_id)
    .bind(clean.source_file_id)
    .bind(clean.crop.as_ref().map(Json))
    .bind(by)
    .execute(&mut *tx)
    .await?;
    let diff = serde_json::json!({
        "event": "logo", "from_file_id": was, "logo_file_id": clean.logo_file_id,
        "changes": [{ "field": "logo", "old": was.is_some().to_string(), "new": clean.logo_file_id.is_some().to_string() }],
    });
    record(&mut tx, ctx, by, store, diff, i18n::tr("settings-company-logo")).await?;
    tx.commit().await?;
    Ok(clean)
}
