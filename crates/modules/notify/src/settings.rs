//! «Настройки › Уведомления» (ADR-0046 п. 7; макет SetNotify): получатели и каналы по ролям, порог и уровень — едины
//! для всех ролей, «Мои каналы» — личные. Без права «Настройки уведомлений» — только своя роль, порог и уровень не
//! меняются.

use contracts::Permission;
use contracts::notify::{
    self as reg, EventDef, Level, NotifyEventSetting, NotifyMine, NotifyRoleOption, NotifySettings, Recipients,
    SaveNotifySettings,
};
use module_core::audit::{self, Action, Confirmed};
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::{FromRow, PgConnection};
use uuid::Uuid;

#[derive(FromRow)]
struct RoleEvent {
    event: String,
    receive: bool,
    in_app: bool,
    desktop: bool,
    telegram: bool,
}

#[derive(FromRow)]
struct Shared {
    event: String,
    threshold: Option<i64>,
    level: Option<String>,
}

#[derive(FromRow)]
struct Mine {
    desktop: bool,
    quiet_from: i32,
    quiet_to: i32,
}

fn level_of(code: &str) -> Option<&'static str> {
    match code {
        "error" => Some(Level::Error.code()),
        "warning" => Some(Level::Warning.code()),
        "info" => Some(Level::Info.code()),
        _ => None,
    }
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

fn default_receive(def: &EventDef, role_code: &str, rights: &[String]) -> bool {
    match def.recipients {
        Recipients::All | Recipients::Requester => true,
        Recipients::With(p) => rights.iter().any(|r| r == p.code()),
        Recipients::Roles(roles) => roles.iter().any(|c| c.as_str() == role_code),
    }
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
    let per_role: Vec<RoleEvent> =
        sqlx::query_as("SELECT event, receive, in_app, desktop, telegram FROM notify_role_events WHERE role_id = $1")
            .bind(role_id)
            .fetch_all(&mut *tx)
            .await?;
    let rights: Vec<String> = sqlx::query_scalar("SELECT permission FROM role_permissions WHERE role_id = $1")
        .bind(role_id)
        .fetch_all(&mut *tx)
        .await?;
    let shared: Vec<Shared> = sqlx::query_as("SELECT event, threshold, level FROM notify_events")
        .fetch_all(&mut *tx)
        .await?;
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
        .map(|def| {
            let sh = shared.iter().find(|x| x.event == def.code);
            let level = match sh.and_then(|x| x.level.as_deref()).and_then(level_of) {
                Some(l) if !def.pinned => l,
                _ => def.level.code(),
            };
            let error = level == "error";
            let receive_locked = error && matches!(def.recipients, Recipients::All);
            let r = per_role.iter().find(|x| x.event == def.code);
            let receive = receive_locked || r.map_or_else(|| default_receive(def, &role_code, &rights), |x| x.receive);
            NotifyEventSetting {
                code: def.code.into(),
                section: def.section.code().into(),
                label: def.label().into(),
                unit: def.threshold_unit.into(),
                threshold: def.threshold.map(|d| sh.and_then(|x| x.threshold).unwrap_or(d)),
                level: level.into(),
                pinned: def.pinned,
                receive,
                receive_locked,
                in_app: receive && (error || r.map_or(def.channels[0], |x| x.in_app)),
                desktop: receive && r.map_or(def.channels[1], |x| x.desktop),
                telegram: receive && (error || r.map_or(def.channels[2], |x| x.telegram)),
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
        mine: NotifyMine {
            desktop: mine.as_ref().is_none_or(|m| m.desktop),
            quiet_from: mine.as_ref().map_or(22 * 60, |m| m.quiet_from),
            quiet_to: mine.as_ref().map_or(8 * 60, |m| m.quiet_to),
            telegram,
            bot: crate::telegram::bot_name(),
        },
    })
}

/// «Сохранить»: каналы роли, порог и уровень (с правом), «Мои каналы». Закреплённое (уровень, «Ошибка» в программе и
/// в Telegram, системные ошибки всем ролям) сервер выставляет сам, что бы ни пришло.
pub async fn save(db: &Db, ctx: &Ctx, req: &SaveNotifySettings) -> AppResult<NotifySettings> {
    let user = ctx.user()?;
    let can_manage = ctx.granted.has(Permission::SettingsNotify);
    let quiet = 0..24 * 60;
    if !quiet.contains(&req.mine.quiet_from) || !quiet.contains(&req.mine.quiet_to) {
        return Err(AppError::Validation(i18n::tr("quiet-hours-format").into()));
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let (role_id, _) = role_for(&mut tx, ctx, user, Some(req.role_id)).await?;
    for e in &req.events {
        let def = reg::event(&e.code).ok_or_else(|| AppError::Validation(i18n::t!("event-unknown", code = e.code)))?;
        let mut level: &str = def.level.code();
        if can_manage {
            if let Some(t) = e.threshold
                && (def.threshold.is_none() || t < 0 || (def.threshold_unit == "minute_of_day" && t >= 24 * 60))
            {
                return Err(AppError::Validation(i18n::t!(
                    "event-bad-threshold",
                    event = def.label()
                )));
            }
            let lvl = if def.pinned {
                None
            } else {
                Some(
                    level_of(&e.level)
                        .ok_or_else(|| AppError::Validation(i18n::t!("event-bad-level", event = def.label())))?,
                )
            };
            if let Some(l) = lvl {
                level = l;
            }
            sqlx::query(
                "INSERT INTO notify_events (tenant_id, event, threshold, level) VALUES ($1, $2, $3, $4)
                 ON CONFLICT (tenant_id, event) DO UPDATE SET threshold = EXCLUDED.threshold, level = EXCLUDED.level",
            )
            .bind(ctx.tenant_id)
            .bind(def.code)
            .bind(e.threshold.filter(|_| def.threshold.is_some()))
            .bind(lvl)
            .execute(&mut *tx)
            .await?;
        } else {
            let saved: Option<Option<String>> = sqlx::query_scalar("SELECT level FROM notify_events WHERE event = $1")
                .bind(def.code)
                .fetch_optional(&mut *tx)
                .await?;
            if let Some(l) = saved.flatten().as_deref().and_then(level_of).filter(|_| !def.pinned) {
                level = l;
            }
        }
        let error = level == "error";
        let receive = e.receive || (error && matches!(def.recipients, Recipients::All));
        sqlx::query(
            "INSERT INTO notify_role_events (tenant_id, role_id, event, receive, in_app, desktop, telegram)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (role_id, event) DO UPDATE SET receive = EXCLUDED.receive, in_app = EXCLUDED.in_app,
                 desktop = EXCLUDED.desktop, telegram = EXCLUDED.telegram",
        )
        .bind(ctx.tenant_id)
        .bind(role_id)
        .bind(def.code)
        .bind(receive)
        .bind(receive && (error || e.in_app))
        .bind(receive && e.desktop)
        .bind(receive && (error || e.telegram))
        .execute(&mut *tx)
        .await?;
    }
    sqlx::query(
        "INSERT INTO notify_user_prefs (user_id, tenant_id, desktop, quiet_from, quiet_to) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (user_id) DO UPDATE SET desktop = EXCLUDED.desktop, quiet_from = EXCLUDED.quiet_from,
             quiet_to = EXCLUDED.quiet_to, updated_at = now()",
    )
    .bind(user)
    .bind(ctx.tenant_id)
    .bind(req.mine.desktop)
    .bind(req.mine.quiet_from)
    .bind(req.mine.quiet_to)
    .execute(&mut *tx)
    .await?;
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
