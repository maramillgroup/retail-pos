//! Правила персонала (ТЗ §9.7, решения владельца 23.12.2026; ADR-0050). Кто что меняет, проверяет сервер:
//! PIN-код и бейдж владельца — только сам владелец; доступ закрывает и открывает только владелец; карточку владельца
//! меняет только владелец; личные данные — только с правом `staff.personal.view`. Владелец в магазине один — тот, кто
//! его зарегистрировал: роль «Владелец» другим не назначают, его роль и доступ не меняет никто (ADR-0115).

use std::collections::BTreeMap;

use chrono::{DateTime, NaiveDate, Utc};
use contracts::Permission;
use contracts::staff::{
    Badge, BadgesRequest, CloseAccess, Employee, EmployeeChange, EmployeeEvent, EmployeeInput, EmployeeList,
    EmployeeRight, EmployeeShift, EmployeeView, NewEmployee, PayScheme, StaffConfirm, StaffRole, TemporaryPin,
};
use module_auth::Account;
use module_core::audit::{self, Action, Confirmed};
use module_core::country;
use platform::{AppError, AppResult, Ctx, Db};
use serde_json::{Value, json};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::payroll;
use crate::repo::{self, EmployeeRow, Profile};

fn refuse<T>(message: &'static str) -> AppResult<T> {
    Err(AppError::Validation(message.into()))
}

fn personal(ctx: &Ctx) -> bool {
    ctx.granted.has(Permission::StaffPersonalView)
}

fn time(at: Option<DateTime<Utc>>) -> Option<String> {
    at.map(|t| t.to_rfc3339())
}

fn date(d: Option<NaiveDate>) -> Option<String> {
    d.map(|d| d.format("%Y-%m-%d").to_string())
}

fn employee(r: EmployeeRow, personal: bool, pay: Option<(Option<PayScheme>, i64)>) -> Employee {
    let (scheme, due) = pay.map_or((None, None), |(s, d)| (s, Some(d)));
    Employee {
        user_id: r.user_id,
        first_name: r.first_name,
        last_name: r.last_name,
        position: r.position,
        role_id: r.role_id,
        role_name: r.role_name,
        role_code: r.role_code,
        registered: r.registered,
        phone: r.phone,
        whatsapp: r.whatsapp,
        hired_at: date(r.hired_at),
        note: r.note,
        birth_date: date(r.birth_date).filter(|_| personal),
        discount_max_bp: r.discount_max_bp,
        on_shift: r.on_shift,
        login_at: time(r.login_at),
        login_device: r.login_device,
        badge_at: time(r.badge_at),
        pin_temporary: r.pin_temporary,
        closed_at: time(r.closed_at),
        closed_reason: r.closed_reason,
        scheme,
        due,
    }
}

async fn target(conn: &mut PgConnection, id: Uuid) -> AppResult<EmployeeRow> {
    repo::employees(conn, Some(id)).await?.pop().ok_or(AppError::NotFound)
}

pub async fn list(db: &Db, ctx: &Ctx) -> AppResult<EmployeeList> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let rows = repo::employees(&mut tx, None).await?;
    let roles = repo::roles(&mut tx).await?;
    let mut pay = if payroll::sees_all(ctx) {
        payroll::brief(&mut tx, ctx).await?
    } else {
        BTreeMap::new()
    };
    tx.commit().await?;
    Ok(EmployeeList {
        rows: rows
            .into_iter()
            .map(|r| {
                let pay = pay.remove(&r.user_id);
                employee(r, personal(ctx), pay)
            })
            .collect(),
        roles: roles
            .into_iter()
            .map(|r| StaffRole {
                id: r.id,
                discount_max_bp: module_auth::default_discount(&r.code),
                code: r.code,
                name: r.name,
            })
            .collect(),
    })
}

pub async fn view(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<EmployeeView> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let row = target(&mut tx, id).await?;
    let month = repo::month(&mut tx, id).await?;
    let shifts = repo::shifts(&mut tx, id).await?;
    let events = repo::events(&mut tx, id).await?;
    let (month_shifts, month_minutes, pay) = payroll::card(&mut tx, ctx, id).await?;
    let rights = module_auth::employee_rights(&mut tx, id).await?;
    tx.commit().await?;
    let all = payroll::sees_all(ctx);
    let today = pay.schemes.iter().find(|s| s.valid_from <= month.today).cloned();
    Ok(EmployeeView {
        personal_tax_id: row.personal_tax_id.clone().filter(|_| personal(ctx)),
        employee: employee(row, personal(ctx), all.then_some((today, pay.due))),
        month: month.month,
        month_shifts,
        month_minutes,
        month_sales: month.sales,
        month_checks: month.checks,
        shifts: shifts
            .into_iter()
            .map(|s| EmployeeShift {
                shift_id: s.shift_id,
                started_at: s.started_at.to_rfc3339(),
                ended_at: time(s.ended_at),
                minutes: s.minutes,
                checks: s.checks,
                sales: s.sales,
            })
            .collect(),
        history: events
            .into_iter()
            .map(event)
            .filter(|e| all || !PAY_EVENTS.contains(&e.event.as_str()))
            .collect(),
        pay: all.then_some(pay),
        rights,
    })
}

/// События зарплаты — только тем, кто видит табель всех.
const PAY_EVENTS: [&str; 8] = [
    "scheme",
    "scheme_delete",
    "timesheet",
    "advance",
    "payout",
    "bonus",
    "deduction",
    "pay_cancel",
];

fn event(r: repo::EventRow) -> EmployeeEvent {
    let diff = r.diff.unwrap_or(Value::Null);
    let text = |k: &str| diff.get(k).and_then(Value::as_str).map(str::to_owned);
    EmployeeEvent {
        at: r.at.to_rfc3339(),
        event: text("event").unwrap_or_else(|| "pin_change".to_owned()),
        author: r.author,
        confirmed_by: r.confirmed_by,
        changes: diff
            .get("changes")
            .and_then(|c| serde_json::from_value::<Vec<EmployeeChange>>(c.clone()).ok())
            .unwrap_or_default(),
        reason: text("reason"),
    }
}

/// Проверенные поля карточки.
struct Clean {
    first_name: String,
    last_name: Option<String>,
    phone: Option<String>,
    role_id: Uuid,
    position: Option<String>,
    hired_at: Option<NaiveDate>,
    whatsapp: Option<String>,
    note: Option<String>,
    discount_max_bp: Option<i32>,
    birth_date: Option<NaiveDate>,
    tax_id: Option<String>,
}

fn text(v: Option<&str>, max: usize, message: &'static str) -> AppResult<Option<String>> {
    let v = v.map(str::trim).filter(|v| !v.is_empty());
    if v.is_some_and(|v| v.chars().count() > max) {
        return refuse(message);
    }
    Ok(v.map(str::to_owned))
}

fn day(v: Option<&str>) -> AppResult<Option<NaiveDate>> {
    v.map(str::trim)
        .filter(|v| !v.is_empty())
        .map(|v| {
            NaiveDate::parse_from_str(v, "%Y-%m-%d")
                .map_err(|_| AppError::Validation(i18n::tr("staff-date-format").into()))
        })
        .transpose()
}

fn clean(b: &EmployeeInput, personal: bool) -> AppResult<Clean> {
    let Some(first_name) = text(Some(&b.first_name), 60, i18n::tr("staff-name-length"))? else {
        return refuse(i18n::tr("staff-name-length"));
    };
    let mut c = Clean {
        first_name,
        last_name: text(b.last_name.as_deref(), 60, i18n::tr("staff-last-name-length"))?,
        phone: country::phone(b.phone.as_deref(), i18n::tr("staff-field-phone"))?,
        role_id: b.role_id,
        position: text(b.position.as_deref(), 60, i18n::tr("staff-position-length"))?,
        hired_at: day(b.hired_at.as_deref())?,
        whatsapp: country::phone(b.whatsapp.as_deref(), i18n::tr("staff-field-whatsapp"))?,
        note: text(b.note.as_deref(), 500, i18n::tr("staff-note-length"))?,
        discount_max_bp: b.discount_max_bp,
        birth_date: None,
        tax_id: None,
    };
    if c.discount_max_bp.is_some_and(|bp| !(1..=10_000).contains(&bp)) {
        return refuse(i18n::tr("staff-discount-range"));
    }
    // Без права присланные личные данные не читаются: сохранение карточки их не затирает.
    if personal {
        c.birth_date = day(b.birth_date.as_deref())?;
        if c.birth_date.is_some_and(|d| d > Utc::now().date_naive()) {
            return refuse(i18n::tr("staff-birth-future"));
        }
        c.tax_id = text(b.personal_tax_id.as_deref(), 20, "bin-length")?;
        if let Some(e) = c.tax_id.as_deref().and_then(|v| country::pack().tax_id_error(v)) {
            return Err(AppError::Validation(e));
        }
    }
    Ok(c)
}

impl Clean {
    fn account(&self) -> Account<'_> {
        Account {
            first_name: &self.first_name,
            last_name: self.last_name.as_deref(),
            phone: self.phone.as_deref(),
            role_id: self.role_id,
            discount_max_bp: self.discount_max_bp,
        }
    }

    fn profile(&self, personal: bool) -> Profile<'_> {
        Profile {
            position: self.position.as_deref(),
            hired_at: self.hired_at,
            whatsapp: self.whatsapp.as_deref(),
            note: self.note.as_deref(),
            personal: personal.then_some((self.birth_date, self.tax_id.as_deref())),
        }
    }
}

/// Выбранная роль — не шире прав того, кто назначает (ADR-0081). «Владелец» — только тому, кто зарегистрировал магазин
/// (`registered`), и назначает её владелец: так возвращают роль, снятую до ADR-0115.
async fn role(conn: &mut PgConnection, ctx: &Ctx, role_id: Uuid, registered: bool) -> AppResult<repo::RoleRow> {
    let Some(role) = repo::roles(conn).await?.into_iter().find(|r| r.id == role_id) else {
        return refuse(i18n::tr("staff-role-choose"));
    };
    if role.code == "owner" {
        if !registered {
            return refuse(i18n::tr("staff-owner-one"));
        }
        if !module_auth::is_owner(conn, ctx.user()?).await? {
            return refuse(i18n::tr("staff-owner-by-owner"));
        }
    }
    module_auth::within_own(conn, ctx, role.id).await?;
    Ok(role)
}

/// Запись в историю сотрудника: событие, что изменено и причина. Личные данные — без значений.
pub(crate) async fn log(
    conn: &mut PgConnection,
    ctx: &Ctx,
    id: Uuid,
    action: Action,
    by: Confirmed,
    diff: Value,
) -> AppResult<()> {
    audit::record(
        conn,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: ctx.user_id,
            device_id: ctx.device_id,
            entity: "users",
            entity_id: id,
            action,
            confirmed_by: by,
            diff: Some(diff),
            comment: None,
        },
    )
    .await
}

pub async fn create(db: &Db, ctx: &Ctx, b: &EmployeeInput) -> AppResult<NewEmployee> {
    let by = ctx.user()?;
    let c = clean(b, personal(ctx))?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let role = role(&mut tx, ctx, c.role_id, false).await?;
    let created = module_auth::create_employee(&mut tx, ctx.tenant_id, &c.account(), by).await?;
    repo::save_profile(&mut tx, ctx.tenant_id, created.user_id, &c.profile(personal(ctx)), by).await?;
    let mut changes = vec![EmployeeChange {
        field: "role".into(),
        old: None,
        new: Some(role.name),
    }];
    if let Some(bp) = c.discount_max_bp {
        changes.push(EmployeeChange {
            field: "discount".into(),
            old: None,
            new: Some(bp.to_string()),
        });
    }
    let diff = json!({ "event": "create", "changes": changes });
    log(&mut tx, ctx, created.user_id, Action::Create, Confirmed::None, diff).await?;
    let about = json!({ "employee_id": created.user_id, "user_id": by, "created": true });
    module_core::outbox::publish(&mut tx, ctx.tenant_id, contracts::events::RIGHTS_CHANGED, about).await?;
    tx.commit().await?;
    Ok(NewEmployee {
        user_id: created.user_id,
        temporary_pin: created.temporary_pin,
    })
}

pub async fn update(db: &Db, ctx: &Ctx, id: Uuid, b: &EmployeeInput) -> AppResult<()> {
    let by = ctx.user()?;
    let c = clean(b, personal(ctx))?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let old = target(&mut tx, id).await?;
    if old.role_code == "owner" && !module_auth::is_owner(&mut tx, by).await? {
        return refuse(i18n::tr("staff-owner-by-owner"));
    }
    let mut role_name = old.role_name.clone();
    if old.role_id != c.role_id {
        if id == by {
            return refuse(i18n::tr("staff-own-role"));
        }
        if old.registered && old.role_code == "owner" {
            return refuse(i18n::tr("staff-owner-fixed"));
        }
        role_name = role(&mut tx, ctx, c.role_id, old.registered).await?.name;
    }
    // Право менять карточки не даёт поднять скидку самому себе.
    if old.discount_max_bp != c.discount_max_bp && id == by && !module_auth::is_owner(&mut tx, by).await? {
        return refuse(i18n::tr("staff-own-discount"));
    }
    let changes = changes(&old, &c, role_name, personal(ctx));
    if changes.is_empty() {
        return Ok(());
    }
    module_auth::update_employee(&mut tx, id, &c.account(), by).await?;
    repo::save_profile(&mut tx, ctx.tenant_id, id, &c.profile(personal(ctx)), by).await?;
    let diff = json!({ "event": "update", "changes": changes });
    log(&mut tx, ctx, id, Action::Update, Confirmed::None, diff).await?;
    if old.role_id != c.role_id {
        let about = json!({ "employee_id": id, "user_id": by });
        module_core::outbox::publish(&mut tx, ctx.tenant_id, contracts::events::RIGHTS_CHANGED, about).await?;
    }
    tx.commit().await?;
    Ok(())
}

/// «Действия в кассе»: что сотрудник делает сам, а что — с разрешением (ADR-0119).
pub async fn set_right(db: &Db, ctx: &Ctx, id: Uuid, want: &EmployeeRight) -> AppResult<EmployeeView> {
    let by = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    if target(&mut tx, id).await?.closed_at.is_some() {
        return refuse(i18n::tr("staff-closed"));
    }
    let was = module_auth::set_employee_right(&mut tx, ctx, id, want).await?;
    let text = |r: &EmployeeRight| match r.max.filter(|_| r.mode == "allow") {
        Some(max) => format!("{} {max}", r.mode),
        None => r.mode.clone(),
    };
    if text(&was) != text(want) {
        let changes = [EmployeeChange {
            field: format!("right.{}", want.code),
            old: Some(text(&was)),
            new: Some(text(want)),
        }];
        let diff = json!({ "event": "update", "changes": changes });
        log(&mut tx, ctx, id, Action::Update, Confirmed::None, diff).await?;
        let about = json!({ "employee_id": id, "user_id": by });
        module_core::outbox::publish(&mut tx, ctx.tenant_id, contracts::events::RIGHTS_CHANGED, about).await?;
        tx.commit().await?;
    }
    view(db, ctx, id).await
}

fn changes(old: &EmployeeRow, c: &Clean, role: String, personal: bool) -> Vec<EmployeeChange> {
    let fields = [
        ("first_name", Some(old.first_name.clone()), Some(c.first_name.clone())),
        ("last_name", old.last_name.clone(), c.last_name.clone()),
        ("phone", old.phone.clone(), c.phone.clone()),
        ("role", Some(old.role_name.clone()), Some(role)),
        ("position", old.position.clone(), c.position.clone()),
        ("whatsapp", old.whatsapp.clone(), c.whatsapp.clone()),
        ("hired_at", date(old.hired_at), date(c.hired_at)),
        ("note", old.note.clone(), c.note.clone()),
        (
            "discount",
            old.discount_max_bp.map(|v| v.to_string()),
            c.discount_max_bp.map(|v| v.to_string()),
        ),
    ];
    let mut out: Vec<EmployeeChange> = fields
        .into_iter()
        .filter(|(_, a, b)| a != b)
        .map(|(field, old, new)| EmployeeChange {
            field: field.into(),
            old,
            new,
        })
        .collect();
    if personal && (old.birth_date != c.birth_date || old.personal_tax_id != c.tax_id) {
        out.push(EmployeeChange {
            field: "personal".into(),
            old: None,
            new: None,
        });
    }
    out
}

/// PIN-код и бейдж: у владельца — только он сам; при закрытом доступе — отказ.
fn may_change_secret(e: &EmployeeRow, by: Uuid) -> AppResult<()> {
    if e.role_code == "owner" && e.user_id != by {
        return refuse(i18n::tr("staff-owner-secret"));
    }
    if e.closed_at.is_some() {
        return refuse(i18n::tr("staff-closed"));
    }
    Ok(())
}

pub async fn reset_pin(db: &Db, ctx: &Ctx, id: Uuid, b: &StaffConfirm) -> AppResult<TemporaryPin> {
    let by = ctx.user()?;
    // Отказ по правилу — до запроса PIN-кода: подтверждать нечего.
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    may_change_secret(&target(&mut tx, id).await?, by)?;
    tx.commit().await?;
    let confirmed = module_auth::confirm(db, ctx, Permission::StaffBadges, b.confirmation.as_ref(), Utc::now()).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let temporary_pin = module_auth::reset_pin(&mut tx, id, by).await?;
    log(
        &mut tx,
        ctx,
        id,
        Action::Update,
        confirmed,
        json!({ "event": "pin_reset" }),
    )
    .await?;
    tx.commit().await?;
    Ok(TemporaryPin { temporary_pin })
}

async fn only_owner(conn: &mut PgConnection, by: Uuid) -> AppResult<()> {
    if module_auth::is_owner(conn, by).await? {
        return Ok(());
    }
    refuse(i18n::tr("staff-access-by-owner"))
}

pub async fn close(db: &Db, ctx: &Ctx, id: Uuid, b: &CloseAccess) -> AppResult<()> {
    let by = ctx.user()?;
    let reason = b.reason.trim();
    if reason.is_empty() || reason.chars().count() > 500 {
        return refuse(i18n::tr("staff-close-reason"));
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    only_owner(&mut tx, by).await?;
    if id == by {
        return refuse(i18n::tr("staff-own-access"));
    }
    let e = target(&mut tx, id).await?;
    if e.closed_at.is_some() {
        return refuse(i18n::tr("staff-already-closed"));
    }
    if e.registered && e.role_code == "owner" {
        return refuse(i18n::tr("staff-owner-fixed"));
    }
    tx.commit().await?;
    let right = Permission::StaffAccessClose;
    let confirmed = module_auth::confirm(db, ctx, right, b.confirmation.as_ref(), Utc::now()).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    module_auth::close_access(&mut tx, id, reason, by).await?;
    module_pos::release(&mut tx, Some(id), None, Some(by)).await?;
    let diff = json!({ "event": "close", "reason": reason });
    log(&mut tx, ctx, id, Action::Update, confirmed, diff).await?;
    tx.commit().await?;
    Ok(())
}

pub async fn open(db: &Db, ctx: &Ctx, id: Uuid, b: &StaffConfirm) -> AppResult<TemporaryPin> {
    let by = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    only_owner(&mut tx, by).await?;
    if target(&mut tx, id).await?.closed_at.is_none() {
        return refuse(i18n::tr("staff-already-open"));
    }
    tx.commit().await?;
    let right = Permission::StaffAccessClose;
    let confirmed = module_auth::confirm(db, ctx, right, b.confirmation.as_ref(), Utc::now()).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let temporary_pin = module_auth::open_access(&mut tx, id, by).await?;
    log(&mut tx, ctx, id, Action::Update, confirmed, json!({ "event": "open" })).await?;
    tx.commit().await?;
    Ok(TemporaryPin { temporary_pin })
}

/// Печать бейджей: новые коды выпускаются после подтверждения — всем выбранным или никому.
pub async fn badges(db: &Db, ctx: &Ctx, b: &BadgesRequest) -> AppResult<Vec<Badge>> {
    let by = ctx.user()?;
    let store = ctx.device()?.store_id;
    let mut ids = Vec::new();
    for id in &b.user_ids {
        if !ids.contains(id) {
            ids.push(*id);
        }
    }
    if ids.is_empty() {
        return refuse(i18n::tr("staff-badges-empty"));
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let rows = repo::employees(&mut tx, None).await?;
    let shop = module_core::tenants::store_name(&mut tx, store).await?;
    tx.commit().await?;
    let mut chosen = Vec::new();
    for id in ids {
        let e = rows.iter().find(|r| r.user_id == id).ok_or(AppError::NotFound)?;
        may_change_secret(e, by)?;
        chosen.push(e);
    }
    let confirmed = module_auth::confirm(db, ctx, Permission::StaffBadges, b.confirmation.as_ref(), Utc::now()).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let mut out = Vec::new();
    for e in chosen {
        let code = module_auth::issue_badge(&mut tx, ctx.tenant_id, e.user_id).await?;
        log(
            &mut tx,
            ctx,
            e.user_id,
            Action::Print,
            confirmed,
            json!({ "event": "badge" }),
        )
        .await?;
        out.push(Badge {
            user_id: e.user_id,
            shop: shop.clone(),
            name: e.first_name.clone(),
            position: e.position.clone().unwrap_or_else(|| e.role_name.clone()),
            code,
        });
    }
    tx.commit().await?;
    Ok(out)
}
