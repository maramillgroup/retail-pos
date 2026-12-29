//! «Настройки › Уведомления» (ADR-0103): события, получатели и время сводок — одни на магазин, меняет их право
//! «Настройки уведомлений» в пределах доверенных ролей; «Мои устройства» — личные, у каждого вошедшего.

use contracts::Permission;
use contracts::api::NotifyScope;
use contracts::notify::{
    self as reg, Audience, EventDef, Freq, Level, NotifyEventInput, NotifyEventSetting, NotifyMine, NotifyRoleOption,
    NotifySettings, NotifyUserOption, SaveNotifySettings,
};
use module_core::audit::{self, Action, Confirmed};
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::{FromRow, PgConnection};
use uuid::Uuid;

use crate::recipients::Setup;
use crate::{devices, digest, recipients};

#[derive(FromRow)]
struct Role {
    id: Uuid,
    name: String,
    rights: Vec<String>,
}

#[derive(FromRow)]
struct Person {
    id: Uuid,
    role_id: Uuid,
    name: String,
}

/// Роли магазина с работающими сотрудниками — список «Кому».
struct Staff {
    roles: Vec<Role>,
    people: Vec<Person>,
    scope: NotifyScope,
}

impl Staff {
    async fn load(conn: &mut PgConnection, user: Uuid) -> AppResult<Staff> {
        let trusted: Option<Vec<Uuid>> = sqlx::query_scalar(
            "SELECT CASE WHEN r.code <> 'owner' THEN r.notify_roles END FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1",
        )
        .bind(user)
        .fetch_one(&mut *conn)
        .await?;
        Ok(Staff {
            // Владелец, Управляющий, Продавец, затем свои роли (замечание 338).
            roles: sqlx::query_as(
                "SELECT id, name, ARRAY(SELECT p.permission FROM role_permissions p WHERE p.role_id = roles.id) AS rights
                 FROM roles
                 ORDER BY CASE code WHEN 'owner' THEN 0 WHEN 'manager' THEN 1 WHEN 'seller' THEN 2 ELSE 3 END, created_at, name",
            )
            .fetch_all(&mut *conn)
            .await?,
            people: sqlx::query_as(
                "SELECT id, role_id, first_name || coalesce(' ' || left(nullif(last_name, ''), 1) || '.', '') AS name
                 FROM users WHERE access_closed_at IS NULL ORDER BY created_at, name",
            )
            .fetch_all(&mut *conn)
            .await?,
            scope: NotifyScope::saved(trusted),
        })
    }

    fn gets(&self, def: &EventDef, role: Uuid) -> bool {
        self.roles.iter().any(|r| r.id == role && def.for_rights(&r.rights))
    }

    fn role_of(&self, user: Uuid) -> Option<Uuid> {
        self.people.iter().find(|p| p.id == user).map(|p| p.role_id)
    }

    /// Без удалённых ролей и сотрудников с закрытым доступом.
    fn live(&self, s: Setup) -> Setup {
        Setup {
            roles: s
                .roles
                .into_iter()
                .filter(|r| self.roles.iter().any(|x| x.id == *r))
                .collect(),
            users: s.users.into_iter().filter(|u| self.role_of(*u).is_some()).collect(),
            ..s
        }
    }

    fn trusted_user(&self, user: Uuid) -> bool {
        self.role_of(user).is_some_and(|r| self.scope.has(r))
    }

    /// Все получатели события — из ролей, доверенных вошедшему.
    fn covers(&self, def: &EventDef, s: &Setup) -> bool {
        self.scope.all
            || (def.audience == Audience::Roles
                && !s.everyone
                && s.roles.iter().all(|r| self.scope.has(*r))
                && s.users.iter().all(|u| self.trusted_user(*u)))
    }

    /// Есть работающий сотрудник, которому событие придёт.
    fn someone(&self, def: &EventDef, s: &Setup) -> bool {
        self.people
            .iter()
            .any(|p| s.includes(p.role_id, p.id) && self.gets(def, p.role_id))
    }
}

/// Настройки уведомлений: события и роли — с правом, «Мои устройства» — любому.
pub async fn get(db: &Db, ctx: &Ctx) -> AppResult<NotifySettings> {
    let user = ctx.user()?;
    let can_manage = ctx.granted.has(Permission::SettingsNotify);
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let staff = Staff::load(&mut tx, user).await?;
    let setups = recipients::load(&mut tx).await?;
    let digest = digest::saved(&mut tx).await?;
    let mine = devices::load(&mut tx, user, ctx.device_id).await?;
    let telegram: Option<String> = sqlx::query_scalar("SELECT name FROM notify_telegram WHERE user_id = $1")
        .bind(user)
        .fetch_optional(&mut *tx)
        .await?;
    let push_here: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT FROM notify_push WHERE user_id = $1 AND device_id = $2)")
            .bind(user)
            .bind(ctx.device_id)
            .fetch_one(&mut *tx)
            .await?;
    let own_device = match ctx.device_id {
        Some(d) => module_core::devices::owner(&mut tx, d).await? == Some(user),
        None => false,
    };
    tx.commit().await?;
    let listed = || reg::EVENTS.iter().filter(|def| can_manage && def.listed());
    let events = listed()
        .map(|def| {
            let s = staff.live(setups.of(def));
            NotifyEventSetting {
                code: def.code.into(),
                section: def.section.code().into(),
                level: def.level.code().into(),
                name: def.name().into(),
                unit: def.threshold_unit.into(),
                threshold: def.threshold.map(|d| s.threshold.unwrap_or(d)),
                freq: s.freq.code().into(),
                freqs: def.freqs().iter().map(|f| f.code().into()).collect(),
                till: s.till,
                till_allowed: def.till,
                personal: def.audience == Audience::Requester,
                editable: staff.covers(def, &s),
                everyone: s.everyone,
                roles: s.roles,
                users: s.users,
            }
        })
        .collect();
    let roles = staff
        .roles
        .iter()
        .filter(|_| can_manage)
        .map(|r| NotifyRoleOption {
            id: r.id,
            name: r.name.clone(),
            users: staff
                .people
                .iter()
                .filter(|p| p.role_id == r.id)
                .map(|p| NotifyUserOption {
                    id: p.id,
                    name: p.name.clone(),
                })
                .collect(),
            closed: listed()
                .filter(|d| !d.for_rights(&r.rights))
                .map(|d| d.code.into())
                .collect(),
            allowed: staff.scope.has(r.id),
        })
        .collect();
    Ok(NotifySettings {
        can_manage,
        whole: can_manage && staff.scope.all,
        roles,
        events,
        digest,
        mine: NotifyMine {
            differ: mine.differ,
            device: mine.device,
            telegram_levels: mine.telegram_levels,
            telegram,
            bot: crate::telegram::bot_name(),
            push_key: crate::push::public_key(),
            push_here,
            own_device,
        },
    })
}

/// Настройка события из окна, проверенная: периодичность, порог, получатели и предел вошедшего.
fn setup_of(staff: &Staff, def: &EventDef, was: &Setup, e: &NotifyEventInput) -> AppResult<Setup> {
    let refuse = |key: &str| {
        AppError::Validation(match key {
            "event-bad-freq" => i18n::t!("event-bad-freq", event = def.name()),
            "event-error-off" => i18n::t!("event-error-off", event = def.name()),
            "event-no-recipient" => i18n::t!("event-no-recipient", event = def.name()),
            "event-other-roles" => i18n::t!("event-other-roles", event = def.name()),
            _ => i18n::t!("event-bad-threshold", event = def.name()),
        })
    };
    let freq = Freq::parse(&e.freq)
        .filter(|f| *f == Freq::Off || def.freqs().contains(f))
        .ok_or_else(|| refuse("event-bad-freq"))?;
    if let Some(t) = e.threshold
        && (def.threshold.is_none() || t < 0 || (def.threshold_unit == "minute_of_day" && t >= 24 * 60))
    {
        return Err(refuse("event-bad-threshold"));
    }
    let mut now = Setup {
        freq,
        till: e.till && def.till,
        everyone: e.everyone,
        roles: if e.everyone { Vec::new() } else { e.roles.clone() },
        users: if e.everyone { Vec::new() } else { e.users.clone() },
        // Значение по умолчанию не записывается: оно может измениться в следующей версии.
        threshold: e
            .threshold
            .map_or(was.threshold, |t| (def.threshold != Some(t)).then_some(t)),
    };
    if def.audience == Audience::Requester {
        (now.everyone, now.roles, now.users) = (was.everyone, was.roles.clone(), was.users.clone());
    }
    now = staff.live(now);
    now.roles.sort_unstable();
    now.roles.dedup();
    now.users.sort_unstable();
    now.users.dedup();
    // Не все роли доверены: чужих не добавить и не убрать, а остальное — только пока чужих среди получателей нет.
    if !staff.scope.all {
        let moved = |a: &[Uuid], b: &[Uuid], ok: &dyn Fn(Uuid) -> bool| {
            a.iter()
                .filter(|x| !b.contains(x))
                .chain(b.iter().filter(|x| !a.contains(x)))
                .all(|x| ok(*x))
        };
        let recipients = now.everyone == was.everyone
            && moved(&now.roles, &was.roles, &|r| staff.scope.has(r))
            && moved(&now.users, &was.users, &|u| staff.trusted_user(u));
        let same = (now.freq, now.till, now.threshold) == (was.freq, was.till, was.threshold);
        if !recipients || !(same || staff.covers(def, was)) {
            return Err(refuse("event-other-roles"));
        }
    }
    // Об ошибке должен узнать хотя бы кто-то.
    if def.level == Level::Error && (freq == Freq::Off || !staff.someone(def, &now)) {
        return Err(refuse("event-error-off"));
    }
    if freq != Freq::Off && !now.everyone && now.roles.is_empty() && now.users.is_empty() {
        return Err(refuse("event-no-recipient"));
    }
    Ok(now)
}

/// Сохранить изменённое: события и время сводок (с правом), «Мои устройства».
pub async fn save(db: &Db, ctx: &Ctx, req: &SaveNotifySettings) -> AppResult<NotifySettings> {
    let user = ctx.user()?;
    // Уведомления магазина — общие: без права меняются только «Мои устройства» (замечание 565).
    if !ctx.granted.has(Permission::SettingsNotify) && (!req.events.is_empty() || req.digest.is_some()) {
        return Err(AppError::Forbidden);
    }
    if let Some(d) = &req.digest
        && (!(0..24 * 60).contains(&d.minute) || !(1..=7).contains(&d.weekday))
    {
        return Err(AppError::Validation(i18n::tr("digest-bad-time").into()));
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let staff = Staff::load(&mut tx, user).await?;
    if req.digest.is_some() && !staff.scope.all {
        return Err(AppError::Forbidden);
    }
    let setups = recipients::load(&mut tx).await?;
    let mut changes = Vec::new();
    for e in &req.events {
        let def = reg::event(&e.code)
            .filter(|d| d.listed())
            .ok_or_else(|| AppError::Validation(i18n::t!("event-unknown", code = e.code)))?;
        let was = staff.live(setups.of(def));
        let now = setup_of(&staff, def, &was, e)?;
        sqlx::query(
            "INSERT INTO notify_events (tenant_id, event, threshold, freq, till, everyone, roles, users)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             ON CONFLICT (tenant_id, event) DO UPDATE SET threshold = EXCLUDED.threshold, freq = EXCLUDED.freq,
                 till = EXCLUDED.till, everyone = EXCLUDED.everyone, roles = EXCLUDED.roles, users = EXCLUDED.users",
        )
        .bind(ctx.tenant_id)
        .bind(def.code)
        .bind(now.threshold)
        .bind(now.freq.code())
        .bind(now.till)
        .bind(now.everyone)
        .bind(&now.roles)
        .bind(&now.users)
        .execute(&mut *tx)
        .await?;
        changes.push(
            serde_json::json!({ "event": def.code, "freq": [was.freq.code(), now.freq.code()],
            "threshold": [was.threshold, now.threshold], "everyone": [was.everyone, now.everyone],
            "roles": [was.roles, now.roles], "users": [was.users, now.users] }),
        );
    }
    let mut own = Vec::new();
    if let Some(d) = &req.digest {
        let was: Option<(i32, i32)> =
            sqlx::query_as("SELECT minute::int, weekday::int FROM notify_digest WHERE tenant_id = app_tenant()")
                .fetch_optional(&mut *tx)
                .await?;
        let clock = |m: i32| format!("{:02}:{:02}", m / 60, m % 60);
        own.extend(audit::Change::new(
            "digest_time",
            was.map(|(m, _)| clock(m)),
            Some(clock(d.minute)),
        ));
        own.extend(audit::Change::new(
            "digest_weekday",
            was.map(|(_, w)| w.to_string()),
            Some(d.weekday.to_string()),
        ));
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
        let was = devices::load(&mut tx, user, ctx.device_id).await?;
        devices::save(&mut tx, ctx.tenant_id, user, ctx.device_id, m).await?;
        let now = devices::load(&mut tx, user, ctx.device_id).await?;
        let shown = |m: &devices::Mine| {
            serde_json::json!({
                "own_levels": m.device.levels, "own_sound": m.device.sound, "own_differ": m.differ,
                "own_quiet": format!("{:02}:{:02}–{:02}:{:02}", m.device.quiet_from / 60, m.device.quiet_from % 60,
                    m.device.quiet_to / 60, m.device.quiet_to % 60),
                "own_telegram": m.telegram_levels,
            })
        };
        own.extend(audit::changes(&shown(&was), &shown(&now))?);
    }
    audit::record(
        &mut tx,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: Some(user),
            device_id: ctx.device_id,
            entity: "notify_settings",
            entity_id: user,
            action: Action::Update,
            confirmed_by: Confirmed::None,
            diff: Some(
                serde_json::json!({ "events": changes, "digest": req.digest, "mine": req.mine, "changes": own }),
            ),
            comment: None,
        },
    )
    .await?;
    tx.commit().await?;
    get(db, ctx).await
}
