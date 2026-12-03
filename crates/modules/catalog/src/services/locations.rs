//! Места хранения (ТЗ 6.3, 9.4): код = зона + стеллаж [+ «-» + полка], метка Code128 «L» + код.

use contracts::catalog::{LocationView, NewRack, NewZone, ZoneView};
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
    let zones = r::zones(&mut tx, store).await?;
    let places = r::locations(&mut tx, store).await?;
    tx.commit().await?;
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
    let name = required(&z.name, 40, "Название зоны")?;
    let store = ctx.device()?.store_id;
    let by = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let used: Vec<String> = r::zones(&mut tx, store).await?.into_iter().map(|z| z.letter).collect();
    let letter = match z.letter.as_deref().map(|l| l.trim().to_uppercase()) {
        Some(l) if l.len() == 1 && l.as_bytes()[0].is_ascii_uppercase() => {
            if used.contains(&l) {
                return Err(AppError::Validation(format!("Зона {l} уже есть")));
            }
            l
        }
        Some(_) => return Err(AppError::Validation("Буква зоны — одна латинская буква A–Z".into())),
        None => (b'A'..=b'Z')
            .map(|b| char::from(b).to_string())
            .find(|l| !used.contains(l))
            .ok_or_else(|| AppError::Validation("Все буквы зон заняты".into()))?,
    };
    let id = Uuid::now_v7();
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
        return Err(AppError::Validation("Номер стеллажа — от 1 до 999".into()));
    }
    if !(0..=99).contains(&n.shelves) {
        return Err(AppError::Validation("Полок — от 0 до 99".into()));
    }
    let store = ctx.device()?.store_id;
    let by = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let zone = r::zone(&mut tx, store, n.zone_id).await?.ok_or(AppError::NotFound)?;
    let shelves: Vec<Option<i16>> = if n.shelves == 0 {
        vec![None]
    } else {
        (1..=n.shelves).map(Some).collect()
    };
    let mut created = Vec::with_capacity(shelves.len());
    for shelf in shelves {
        let id = Uuid::now_v7();
        let code = location_code(&zone.letter, n.rack, shelf);
        r::insert_location(&mut tx, id, ctx.tenant_id, store, zone.id, n.rack, shelf, &code, by)
            .await
            .map_err(|e| match repo::unique_violation(&e) {
                Some(_) => AppError::Validation(format!("Место {code} уже есть")),
                None => AppError::Db(e),
            })?;
        created.push(LocationView {
            id,
            label_code: format!("L{code}"),
            code,
            rack: n.rack,
            shelf,
            disabled: false,
        });
    }
    record(
        &mut tx,
        ctx,
        "location_zones",
        zone.id,
        Action::Update,
        serde_json::json!({ "rack": n.rack, "locations": created.iter().map(|l| l.code.clone()).collect::<Vec<_>>() }),
    )
    .await?;
    tx.commit().await?;
    Ok(created)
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
        return Err(AppError::Validation(
            "На месте лежат товары — сначала переложите их".into(),
        ));
    }
    if !r::disable(&mut tx, id, by).await? {
        return Err(AppError::Validation("Место уже не используется".into()));
    }
    record(
        &mut tx,
        ctx,
        "locations",
        id,
        Action::Update,
        serde_json::json!({ "disabled": true }),
    )
    .await?;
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
