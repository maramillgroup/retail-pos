//! «Настройки › Уведомления» (ADR-0046 п. 7, ADR-0084): периодичность и место показа — по ролям, пороги и время
//! сводок — одни на магазин, «Мои каналы» — личные. Без права «Настройки уведомлений» своя роль видна, но не меняется
//! (замечание 565).

use contracts::Permission;
use contracts::notify::{
    self as reg, EventDef, Freq, Level, NotifyEventInput, NotifyEventSetting, NotifyMine, NotifyRoleOption,
    NotifySettings, Places, Rule, SaveNotifySettings,
};
use module_core::audit::{self, Action, Confirmed};
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::{FromRow, PgConnection};
use uuid::Uuid;

use crate::digest;

#[derive(FromRow)]
struct Saved {
    event: String,
    freq: String,
    in_app: bool,
    till: bool,
    desktop: bool,
    telegram: bool,
}

impl Saved {
    fn rule(&self) -> Option<Rule> {
        Some(Rule {
            freq: Freq::parse(&self.freq)?,
            places: Places {
                app: self.in_app,
                till: self.till,
                desktop: self.desktop,
                telegram: self.telegram,
            },
        })
    }
}

#[derive(FromRow)]
struct Mine {
    desktop: bool,
    quiet_from: i32,
    quiet_to: i32,
}

/// Роль, которую сотрудник может настраивать: любая — с правом, иначе только своя.
async fn role_for(conn: &mut PgConnection, ctx: &Ctx, user: Uuid, asked: Option<Uuid>) -> AppResult<(Uuid, String)> {
    let (own_id, own_code): (Uuid, String) =
        sqlx::query_as("SELECT r.id, r.code FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1")
            .bind(user)
            .fetch_one(&mut *conn)
            .await?;
    match asked {
        Some(id) if id != own_id => {
            if !ctx.granted.has(Permission::SettingsNotify) {
                return Err(AppError::Forbidden);
            }
            let code: Option<String> = sqlx::query_scalar("SELECT code FROM roles WHERE id = $1")
                .bind(id)
                .fetch_optional(&mut *conn)
                .await?;
            Ok((id, code.ok_or(AppError::NotFound)?))
        }
        _ => Ok((own_id, own_code)),
    }
}

async fn role_rights(conn: &mut PgConnection, role: Uuid) -> AppResult<Vec<String>> {
    Ok(
        sqlx::query_scalar("SELECT permission FROM role_permissions WHERE role_id = $1")
            .bind(role)
            .fetch_all(conn)
            .await?,
    )
}

/// Настройки уведомлений для роли (своей — без права «Настройки уведомлений»).
pub async fn get(db: &Db, ctx: &Ctx, role: Option<Uuid>) -> AppResult<NotifySettings> {
    let user = ctx.user()?;
    let can_manage = ctx.granted.has(Permission::SettingsNotify);
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let (role_id, role_code) = role_for(&mut tx, ctx, user, role).await?;
    let roles: Vec<(Uuid, String)> = if can_manage {
        // Владелец, Управляющий, Продавец, затем свои роли (замечание 338).
        sqlx::query_as(
            "SELECT id, name FROM roles
             ORDER BY CASE code WHEN 'owner' THEN 0 WHEN 'manager' THEN 1 WHEN 'seller' THEN 2 ELSE 3 END, created_at, name",
        )
            .fetch_all(&mut *tx)
            .await?
    } else {
        sqlx::query_as("SELECT id, name FROM roles WHERE id = $1")
            .bind(role_id)
            .fetch_all(&mut *tx)
            .await?
    };
    let rules: Vec<Saved> =
        sqlx::query_as("SELECT event, freq, in_app, till, desktop, telegram FROM notify_rules WHERE role_id = $1")
            .bind(role_id)
            .fetch_all(&mut *tx)
            .await?;
    let rights = role_rights(&mut tx, role_id).await?;
    let limits: Vec<(String, Option<i64>)> = sqlx::query_as("SELECT event, threshold FROM notify_events")
        .fetch_all(&mut *tx)
        .await?;
    let digest = digest::saved(&mut tx).await?;
    let mine: Option<Mine> =
        sqlx::query_as("SELECT desktop, quiet_from, quiet_to FROM notify_user_prefs WHERE user_id = $1")
            .bind(user)
            .fetch_optional(&mut *tx)
            .await?;
    let telegram: Option<String> = sqlx::query_scalar("SELECT name FROM notify_telegram WHERE user_id = $1")
        .bind(user)
        .fetch_optional(&mut *tx)
        .await?;
    tx.commit().await?;
    let events = reg::EVENTS
        .iter()
        .filter(|def| def.listed())
        .map(|def| {
            let rule = rules
                .iter()
                .find(|x| x.event == def.code)
                .and_then(Saved::rule)
                .unwrap_or_else(|| def.rule(&role_code));
            let limit = limits.iter().find(|(e, _)| e == def.code).and_then(|(_, t)| *t);
            NotifyEventSetting {
                code: def.code.into(),
                section: def.section.code().into(),
                level: def.level.code().into(),
                name: def.name().into(),
                unit: def.threshold_unit.into(),
                threshold: def.threshold.map(|d| limit.unwrap_or(d)),
                freq: rule.freq.code().into(),
                freqs: def.freqs().iter().map(|f| f.code().into()).collect(),
                in_app: rule.places.app,
                till: rule.places.till && def.till,
                till_allowed: def.till,
                closed: !def.for_rights(&rights),
                desktop: rule.places.desktop,
                telegram: rule.places.telegram,
            }
        })
        .collect();
    Ok(NotifySettings {
        roles: roles
            .into_iter()
            .map(|(id, name)| NotifyRoleOption { id, name })
            .collect(),
        role_id,
        can_manage,
        events,
        digest,
        mine: NotifyMine {
            desktop: mine.as_ref().is_none_or(|m| m.desktop),
            quiet_from: mine.as_ref().map_or(22 * 60, |m| m.quiet_from),
            quiet_to: mine.as_ref().map_or(8 * 60, |m| m.quiet_to),
            telegram,
            bot: crate::telegram::bot_name(),
        },
    })
}

/// Настройка события из окна: периодичность и места — только те, что событию разрешены.
fn rule_of(def: &EventDef, e: &NotifyEventInput) -> AppResult<Rule> {
    let bad = || AppError::Validation(i18n::t!("event-bad-freq", event = def.name()));
    let freq = Freq::parse(&e.freq).ok_or_else(bad)?;
    if freq != Freq::Off && !def.freqs().contains(&freq) {
        return Err(bad());
    }
    let places = Places {
        app: e.in_app,
        till: e.till && def.till,
        desktop: e.desktop,
        telegram: e.telegram,
    };
    if !places.any() {
        return Err(AppError::Validation(i18n::t!("event-no-place", event = def.name())));
    }
    Ok(Rule { freq, places })
}

/// Об ошибке должен узнать хотя бы кто-то: у последней роли её не выключить.
async fn someone_else(conn: &mut PgConnection, def: &EventDef, role: Uuid) -> AppResult<bool> {
    let others: Vec<(String, Option<String>, Vec<String>)> = sqlx::query_as(
        "SELECT r.code, e.freq, ARRAY(SELECT p.permission FROM role_permissions p WHERE p.role_id = r.id) FROM roles r LEFT JOIN notify_rules e ON e.role_id = r.id AND e.event = $1
         WHERE r.id <> $2 AND EXISTS (SELECT 1 FROM users u WHERE u.role_id = r.id AND u.access_closed_at IS NULL)",
    )
    .bind(def.code)
    .bind(role)
    .fetch_all(conn)
    .await?;
    Ok(others.iter().any(|(code, freq, rights)| {
        let on = match freq {
            Some(f) => f != Freq::Off.code(),
            None => def.rule(code).freq != Freq::Off,
        };
        on && def.for_rights(rights)
    }))
}

/// Сохранить изменённое: настройки роли, пороги и время сводок (с правом), «Мои каналы».
pub async fn save(db: &Db, ctx: &Ctx, req: &SaveNotifySettings) -> AppResult<NotifySettings> {
    let user = ctx.user()?;
    let can_manage = ctx.granted.has(Permission::SettingsNotify);
    // Уведомления роли — общие для всех её сотрудников: без права меняются только «Мои каналы» (замечание 565).
    if !can_manage && (!req.events.is_empty() || req.digest.is_some()) {
        return Err(AppError::Forbidden);
    }
    let day = 0..24 * 60;
    if let Some(m) = &req.mine
        && (!day.contains(&m.quiet_from) || !day.contains(&m.quiet_to))
    {
        return Err(AppError::Validation(i18n::tr("quiet-hours-format").into()));
    }
    if let Some(d) = &req.digest
        && (!day.contains(&d.minute) || !(1..=7).contains(&d.weekday))
    {
        return Err(AppError::Validation(i18n::tr("digest-bad-time").into()));
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let (role_id, _) = role_for(&mut tx, ctx, user, Some(req.role_id)).await?;
    for e in &req.events {
        let def = reg::event(&e.code).ok_or_else(|| AppError::Validation(i18n::t!("event-unknown", code = e.code)))?;
        let rule = rule_of(def, e)?;
        if rule.freq == Freq::Off && def.level == Level::Error && !someone_else(&mut tx, def, role_id).await? {
            return Err(AppError::Validation(i18n::t!("event-error-off", event = def.name())));
        }
        if let Some(t) = e.threshold {
            if def.threshold.is_none() || t < 0 || (def.threshold_unit == "minute_of_day" && t >= 24 * 60) {
                return Err(AppError::Validation(i18n::t!(
                    "event-bad-threshold",
                    event = def.name()
                )));
            }
            // Значение по умолчанию не записывается: оно может измениться в следующей версии.
            sqlx::query(
                "INSERT INTO notify_events (tenant_id, event, threshold) VALUES ($1, $2, $3)
                 ON CONFLICT (tenant_id, event) DO UPDATE SET threshold = EXCLUDED.threshold",
            )
            .bind(ctx.tenant_id)
            .bind(def.code)
            .bind(e.threshold.filter(|t| def.threshold != Some(*t)))
            .execute(&mut *tx)
            .await?;
        }
        sqlx::query(
            "INSERT INTO notify_rules (tenant_id, role_id, event, freq, in_app, till, desktop, telegram)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             ON CONFLICT (role_id, event) DO UPDATE SET freq = EXCLUDED.freq, in_app = EXCLUDED.in_app,
                 till = EXCLUDED.till, desktop = EXCLUDED.desktop, telegram = EXCLUDED.telegram",
        )
        .bind(ctx.tenant_id)
        .bind(role_id)
        .bind(def.code)
        .bind(rule.freq.code())
        .bind(rule.places.app)
        .bind(rule.places.till)
        .bind(rule.places.desktop)
        .bind(rule.places.telegram)
        .execute(&mut *tx)
        .await?;
    }
    if let Some(d) = &req.digest {
        sqlx::query(
            "INSERT INTO notify_digest (tenant_id, minute, weekday) VALUES ($1, $2, $3)
             ON CONFLICT (tenant_id) DO UPDATE SET minute = EXCLUDED.minute, weekday = EXCLUDED.weekday",
        )
        .bind(ctx.tenant_id)
        .bind(d.minute)
        .bind(d.weekday)
        .execute(&mut *tx)
        .await?;
        digest::reschedule(&mut tx).await?;
    }
    if let Some(m) = &req.mine {
        sqlx::query(
            "INSERT INTO notify_user_prefs (user_id, tenant_id, desktop, quiet_from, quiet_to) VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (user_id) DO UPDATE SET desktop = EXCLUDED.desktop, quiet_from = EXCLUDED.quiet_from,
                 quiet_to = EXCLUDED.quiet_to, updated_at = now()",
        )
        .bind(user)
        .bind(ctx.tenant_id)
        .bind(m.desktop)
        .bind(m.quiet_from)
        .bind(m.quiet_to)
        .execute(&mut *tx)
        .await?;
    }
    audit::record(
        &mut tx,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: Some(user),
            device_id: ctx.device_id,
            entity: "notify_settings",
            entity_id: role_id,
            action: Action::Update,
            confirmed_by: Confirmed::None,
            diff: Some(serde_json::json!({ "events": req.events.len(), "shared": can_manage })),
            comment: None,
        },
    )
    .await?;
    tx.commit().await?;
    get(db, ctx, Some(role_id)).await
}
