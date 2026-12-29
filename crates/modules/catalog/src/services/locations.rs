//! Места хранения (ТЗ 6.3, 9.4): код = зона + стеллаж [+ «-» + полка], метка Code128 «L» + код.

use contracts::catalog::{LocationInput, LocationView, NewRack, NewZone, PlaceLabelsPrinted, ZoneView};
use module_core::audit::{self, Action, Confirmed};
use platform::{AppError, AppResult, Ctx, Db};
use uuid::Uuid;

use super::required;
use crate::repo::{self, locations as r};

/// Код места: «A5» или «D1-4» (ТЗ 7.7).
pub fn location_code(letter: &str, rack: i16, shelf: Option<i16>) -> String {
    match shelf {
        Some(s) => format!("{letter}{rack}-{s}"),
        None => format!("{letter}{rack}"),
    }
}

pub async fn list(db: &Db, ctx: &Ctx) -> AppResult<Vec<ZoneView>> {
    let store = ctx.device()?.store_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let v = list_in(&mut tx, store).await?;
    tx.commit().await?;
    Ok(v)
}

/// Последний счёт мест — дата проведённой инвентаризации.
pub async fn mark_counted(
    conn: &mut sqlx::PgConnection,
    ids: &[Uuid],
    at: chrono::DateTime<chrono::Utc>,
) -> AppResult<()> {
    sqlx::query("UPDATE locations SET last_counted_at = $2 WHERE id = ANY($1)")
        .bind(ids)
        .bind(at)
        .execute(conn)
        .await?;
    Ok(())
}

/// Зоны и места магазина для других модулей (список мест со сводкой товара — `stock`).
pub async fn list_in(conn: &mut sqlx::PgConnection, store: Uuid) -> AppResult<Vec<ZoneView>> {
    let zones = r::zones(&mut *conn, store).await?;
    let places = r::locations(&mut *conn, store).await?;
    // Дата пересчёта — по часовому поясу магазина (замечание 360).
    let offset = module_core::settings::tenant_offset(&mut *conn).await?;
    Ok(zones
        .into_iter()
        .map(|z| ZoneView {
            locations: places
                .iter()
                .filter(|l| l.zone_id == z.id)
                .map(|l| LocationView {
                    id: l.id,
                    code: l.code.clone(),
                    label_code: l.label_code.clone(),
                    rack: l.rack,
                    shelf: l.shelf,
                    disabled: l.disabled,
                    description: l.description.clone(),
                    last_counted_at: l
                        .last_counted_at
                        .map(|t| t.with_timezone(&offset).date_naive().to_string()),
                    label_printed: l.label_printed,
                })
                .collect(),
            id: z.id,
            letter: z.letter,
            name: z.name,
        })
        .collect())
}

/// Новая зона: буква A–Z (или первая свободная) и название («Зал», «Склад»).
pub async fn create_zone(db: &Db, ctx: &Ctx, z: &NewZone) -> AppResult<ZoneView> {
    let name = required(&z.name, 40, i18n::tr("zone-name"))?;
    let store = ctx.device()?.store_id;
    let by = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let used: Vec<String> = r::zones(&mut tx, store).await?.into_iter().map(|z| z.letter).collect();
    let letter = match z.letter.as_deref().map(|l| l.trim().to_uppercase()) {
        Some(l) if l.len() == 1 && l.as_bytes()[0].is_ascii_uppercase() => {
            if used.contains(&l) {
                return Err(AppError::Validation(i18n::t!("zone-exists", l = l)));
            }
            l
        }
        Some(_) => return Err(AppError::Validation(i18n::tr("zone-letter").into())),
        None => (b'A'..=b'Z')
            .map(|b| char::from(b).to_string())
            .find(|l| !used.contains(l))
            .ok_or_else(|| AppError::Validation(i18n::tr("zone-letters-taken").into()))?,
    };
    let id = repo::same_id(&mut tx, "location_zones", &[&store.to_string(), &letter, &name]).await?;
    r::insert_zone(&mut tx, id, ctx.tenant_id, store, &letter, &name, by).await?;
    record(
        &mut tx,
        ctx,
        "location_zones",
        id,
        Action::Create,
        serde_json::json!({ "letter": letter, "name": name }),
    )
    .await?;
    tx.commit().await?;
    Ok(ZoneView {
        id,
        letter,
        name,
        locations: Vec::new(),
    })
}

/// «+ Стеллаж»: места по числу полок; без полок — одно место (ТЗ 9.4).
pub async fn create_rack(db: &Db, ctx: &Ctx, n: &NewRack) -> AppResult<Vec<LocationView>> {
    if !(1..=999).contains(&n.rack) {
        return Err(AppError::Validation(i18n::tr("rack-number-range").into()));
    }
    if !(0..=99).contains(&n.shelves) {
        return Err(AppError::Validation(i18n::tr("shelf-count-range").into()));
    }
    let description = n
        .description
        .as_deref()
        .map(str::trim)
        .filter(|d| !d.is_empty())
        .map(str::to_owned);
    if description.as_deref().is_some_and(|d| d.chars().count() > 60) {
        return Err(AppError::Validation(i18n::tr("location-note-length").into()));
    }
    let store = ctx.device()?.store_id;
    let by = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let zone = r::zone(&mut tx, store, n.zone_id).await?.ok_or(AppError::NotFound)?;
    let offset = module_core::settings::tenant_offset(&mut tx).await?;
    let shelves: Vec<Option<i16>> = if n.shelves == 0 {
        vec![None]
    } else {
        (1..=n.shelves).map(Some).collect()
    };
    let mut created = Vec::with_capacity(shelves.len());
    for shelf in shelves {
        let code = location_code(&zone.letter, n.rack, shelf);
        if let Some((id, last_counted_at, label_printed)) =
            r::restore_disabled(&mut tx, store, &code, description.as_deref(), by).await?
        {
            created.push(LocationView {
                id,
                label_code: format!("L{code}"),
                code,
                rack: n.rack,
                shelf,
                disabled: false,
                description: description.clone(),
                last_counted_at: last_counted_at.map(|t| t.with_timezone(&offset).date_naive().to_string()),
                label_printed,
            });
            continue;
        }
        let id = repo::same_id(&mut tx, "locations", &[&store.to_string(), &code]).await?;
        r::insert_location(
            &mut tx,
            id,
            ctx.tenant_id,
            store,
            zone.id,
            n.rack,
            shelf,
            &code,
            None,
            by,
        )
        .await
        .map_err(|e| match repo::unique_violation(&e) {
            Some(_) => AppError::Validation(i18n::t!("location-exists", code = code)),
            None => AppError::Db(e),
        })?;
        created.push(LocationView {
            id,
            label_code: format!("L{code}"),
            code,
            rack: n.rack,
            shelf,
            disabled: false,
            description: description.clone(),
            last_counted_at: None,
            label_printed: false,
        });
    }
    record(
        &mut tx,
        ctx,
        "location_zones",
        zone.id,
        Action::Update,
        serde_json::json!({ "letter": zone.letter, "rack": n.rack, "locations": created.iter().map(|l| l.code.clone()).collect::<Vec<_>>() }),
    )
    .await?;
    tx.commit().await?;
    Ok(created)
}

fn check_place(p: &LocationInput) -> AppResult<Option<String>> {
    if !(1..=999).contains(&p.rack) {
        return Err(AppError::Validation(i18n::tr("rack-number-range").into()));
    }
    if p.shelf.is_some_and(|s| !(1..=99).contains(&s)) {
        return Err(AppError::Validation(i18n::tr("shelf-range").into()));
    }
    let d = p
        .description
        .as_deref()
        .map(str::trim)
        .filter(|d| !d.is_empty())
        .map(str::to_owned);
    if d.as_deref().is_some_and(|d| d.chars().count() > 60) {
        return Err(AppError::Validation(i18n::tr("location-note-length").into()));
    }
    Ok(d)
}

/// «Новое место»: одно место; код собирается из зоны, стеллажа и полки (ТЗ 7.7).
pub async fn create_location(db: &Db, ctx: &Ctx, p: &LocationInput) -> AppResult<LocationView> {
    let description = check_place(p)?;
    let store = ctx.device()?.store_id;
    let by = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let zone = r::zone(&mut tx, store, p.zone_id).await?.ok_or(AppError::NotFound)?;
    let offset = module_core::settings::tenant_offset(&mut tx).await?;
    let code = location_code(&zone.letter, p.rack, p.shelf);
    if let Some((id, last_counted_at, label_printed)) =
        r::restore_disabled(&mut tx, store, &code, description.as_deref(), by).await?
    {
        record(
            &mut tx,
            ctx,
            "locations",
            id,
            Action::Update,
            serde_json::json!({ "code": code, "disabled": false }),
        )
        .await?;
        tx.commit().await?;
        return Ok(LocationView {
            id,
            label_code: format!("L{code}"),
            code,
            rack: p.rack,
            shelf: p.shelf,
            disabled: false,
            description,
            last_counted_at: last_counted_at.map(|t| t.with_timezone(&offset).date_naive().to_string()),
            label_printed,
        });
    }
    let id = repo::same_id(&mut tx, "locations", &[&store.to_string(), &code]).await?;
    r::insert_location(
        &mut tx,
        id,
        ctx.tenant_id,
        store,
        zone.id,
        p.rack,
        p.shelf,
        &code,
        description.as_deref(),
        by,
    )
    .await
    .map_err(|e| match repo::unique_violation(&e) {
        Some(_) => AppError::Validation(i18n::t!("location-exists", code = code)),
        None => AppError::Db(e),
    })?;
    record(
        &mut tx,
        ctx,
        "locations",
        id,
        Action::Create,
        serde_json::json!({ "code": code }),
    )
    .await?;
    tx.commit().await?;
    Ok(LocationView {
        id,
        label_code: format!("L{code}"),
        code,
        rack: p.rack,
        shelf: p.shelf,
        disabled: false,
        description,
        last_counted_at: None,
        label_printed: false,
    })
}

/// Правка места: зона, стеллаж, полка, описание; код и метка собираются заново.
pub async fn update_location(db: &Db, ctx: &Ctx, id: Uuid, p: &LocationInput) -> AppResult<()> {
    let description = check_place(p)?;
    let store = ctx.device()?.store_id;
    let by = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    if r::location_store(&mut tx, id).await? != Some(store) {
        return Err(AppError::NotFound);
    }
    let zone = r::zone(&mut tx, store, p.zone_id).await?.ok_or(AppError::NotFound)?;
    let code = location_code(&zone.letter, p.rack, p.shelf);
    let was = place_state(&mut tx, id).await?;
    let updated = r::update_location(&mut tx, id, zone.id, p.rack, p.shelf, &code, description.as_deref(), by)
        .await
        .map_err(|e| match repo::unique_violation(&e) {
            Some(_) => AppError::Validation(i18n::t!("location-exists", code = code)),
            None => AppError::Db(e),
        })?;
    if !updated {
        return Err(AppError::Validation(i18n::tr("location-unused-edit").into()));
    }
    let changes = audit::changes(&was, &serde_json::json!({ "code": code, "description": description }))?;
    if !changes.is_empty() {
        let diff = serde_json::json!({ "code": code, "description": description, "changes": changes });
        record(&mut tx, ctx, "locations", id, Action::Update, diff).await?;
    }
    tx.commit().await?;
    Ok(())
}

/// Код и описание места — для журнала действий.
async fn place_state(conn: &mut sqlx::PgConnection, id: Uuid) -> AppResult<serde_json::Value> {
    Ok(sqlx::query_scalar(
        "SELECT jsonb_build_object('code', code, 'description', description) FROM locations WHERE id = $1",
    )
    .bind(id)
    .fetch_one(conn)
    .await?)
}

/// Метки мест напечатаны — для выбора «Только новые, без меток».
pub async fn labels_printed(db: &Db, ctx: &Ctx, p: &PlaceLabelsPrinted) -> AppResult<()> {
    let store = ctx.device()?.store_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    r::mark_labels_printed(&mut tx, store, &p.ids).await?;
    let codes: Vec<String> =
        sqlx::query_scalar("SELECT code FROM locations WHERE id = ANY($1) AND store_id = $2 ORDER BY code")
            .bind(&p.ids)
            .bind(store)
            .fetch_all(&mut *tx)
            .await?;
    if !codes.is_empty() {
        // Печатают сразу много мест: запись — о магазине, перечень мест — в ней.
        let diff = serde_json::json!({ "labels": codes.len(), "places": codes });
        record(&mut tx, ctx, "locations", store, Action::Print, diff).await?;
    }
    tx.commit().await?;
    Ok(())
}

/// «Не использовать»: место скрывается; с товаром — сначала переложить (ТЗ 9.4).
pub async fn disable(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<()> {
    let store = ctx.device()?.store_id;
    let by = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    if r::location_store(&mut tx, id).await? != Some(store) {
        return Err(AppError::NotFound);
    }
    if r::products_on(&mut tx, id).await? > 0 {
        return Err(AppError::Validation(i18n::tr("location-has-goods").into()));
    }
    if !r::disable(&mut tx, id, by).await? {
        return Err(AppError::Validation(i18n::tr("location-already-unused").into()));
    }
    let code = place_state(&mut tx, id).await?["code"].take();
    let diff = serde_json::json!({ "code": code, "disabled": true });
    record(&mut tx, ctx, "locations", id, Action::Update, diff).await?;
    tx.commit().await?;
    Ok(())
}

async fn record(
    conn: &mut sqlx::PgConnection,
    ctx: &Ctx,
    entity: &str,
    id: Uuid,
    action: Action,
    diff: serde_json::Value,
) -> AppResult<()> {
    audit::record(
        conn,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: ctx.user_id,
            device_id: ctx.device_id,
            entity,
            entity_id: id,
            action,
            confirmed_by: Confirmed::None,
            diff: Some(diff),
            comment: None,
        },
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::location_code;

    #[test]
    fn codes_from_tz() {
        assert_eq!(location_code("A", 5, None), "A5");
        assert_eq!(location_code("D", 1, Some(4)), "D1-4");
    }
}
