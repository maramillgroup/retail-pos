//! Встроенные роли и права по умолчанию (ТЗ 5.1–5.3).

use contracts::api::NotifyScope;
use contracts::{MATRIX, Permission, PermissionDef, RoleCode};
use module_core::audit::{self, Action, Confirmed};
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::repo;

/// Блоки Главной по ролям (ТЗ 5.3).
pub(crate) fn home_blocks(role: RoleCode) -> Vec<String> {
    let blocks: &[&str] = match role {
        RoleCode::Owner => &[
            "store_kpi",
            "profit",
            "attention",
            "revenue_chart",
            "now_in_store",
            "top_products",
            "recent_events",
        ],
        RoleCode::Manager => &[
            "store_kpi",
            "attention",
            "revenue_chart",
            "now_in_store",
            "top_products",
            "recent_events",
        ],
        RoleCode::Seller => &["my_sales", "attention", "now_in_store"],
        RoleCode::Custom => &[],
    };
    blocks.iter().map(|b| (*b).to_owned()).collect()
}

pub struct BuiltinRoles {
    pub owner: Uuid,
    pub manager: Uuid,
    pub seller: Uuid,
}

/// Создаёт роли Владелец, Управляющий, Продавец с правами по матрице 5.2.
pub async fn create_builtin_roles(conn: &mut PgConnection, tenant_id: Uuid) -> AppResult<BuiltinRoles> {
    let owner = create(conn, tenant_id, RoleCode::Owner, "Владелец").await?;
    let manager = create(conn, tenant_id, RoleCode::Manager, "Управляющий").await?;
    let seller = create(conn, tenant_id, RoleCode::Seller, "Продавец").await?;
    Ok(BuiltinRoles { owner, manager, seller })
}

async fn create(conn: &mut PgConnection, tenant_id: Uuid, code: RoleCode, name: &str) -> AppResult<Uuid> {
    let role_id = Uuid::now_v7();
    repo::insert_role(conn, role_id, tenant_id, code.as_str(), name, &home_blocks(code)).await?;
    for def in MATRIX.iter().filter(|d| !d.permission.by_employee()) {
        let grant = def.default_for(code);
        if grant.is_granted() {
            repo::insert_role_permission(
                conn,
                tenant_id,
                role_id,
                def.permission.code(),
                grant.scope(),
                grant.require_pin(),
            )
            .await?;
        }
    }
    Ok(role_id)
}

/// Роль с правами по разделам матрицы 5.2 (в порядке матрицы) и блоками Главной.
pub async fn detail(db: &Db, ctx: &Ctx, role_id: Uuid) -> AppResult<contracts::api::RoleDetail> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let head = repo::role_head(&mut tx, role_id).await?.ok_or(AppError::NotFound)?;
    let grants = repo::role_grants_full(&mut tx, role_id).await?;
    let limited = !super::authz::is_owner(&mut tx, ctx.user()?).await?;
    let notify_yours = notify_scope(&mut tx, ctx).await?;
    tx.commit().await?;
    let editable = head.code != RoleCode::Owner.as_str();
    Ok(contracts::api::RoleDetail {
        role_id: head.id,
        code: head.code,
        name: head.name,
        home_blocks: head.home_blocks,
        permissions: MATRIX
            .iter()
            .filter(|d| !editable || !d.permission.owner_only())
            .map(|d| {
                let p = d.permission;
                let g = grants.iter().find(|(c, _, _)| c == p.code());
                let denied = p.askable() && editable && head.denied.iter().any(|c| c == p.code());
                contracts::api::RolePermissionView {
                    code: d.permission.code().to_owned(),
                    section: d.section().to_owned(),
                    title: d.title().to_owned(),
                    granted: g.is_some(),
                    require_pin: if p.by_employee() {
                        head.discount_pin
                    } else {
                        g.is_some_and(|(_, _, pin)| *pin)
                    },
                    scoped: d.scoped(),
                    scope: g.map_or_else(|| "all".to_owned(), |(_, s, _)| s.clone()),
                    requires: d.permission.requires().map(|p| p.code().to_owned()),
                    yours: limited.then(|| yours(ctx, d.permission).to_owned()),
                    opens: Some(contracts::menu::Section::any_opened_by(d.permission)),
                    confirmable: Some(p.confirmable()),
                    askable: Some(p.askable() && !p.by_employee()),
                    by_employee: Some(p.by_employee()),
                    denied: Some(denied),
                }
            })
            .collect(),
        editable,
        notify: NotifyScope::saved(head.notify_roles),
        notify_yours,
        confirm_personal: head.confirm_personal,
        discount_free_bp: Some(head.discount_free_bp),
    })
}

/// Уведомления каких ролей меняет сам вошедший (ADR-0103).
async fn notify_scope(conn: &mut PgConnection, ctx: &Ctx) -> AppResult<NotifyScope> {
    let user = ctx.user()?;
    if super::authz::is_owner(&mut *conn, user).await? {
        return Ok(NotifyScope::default());
    }
    if !ctx.granted.has(Permission::SettingsNotify) {
        return Ok(NotifyScope::saved(Some(Vec::new())));
    }
    let saved = match repo::user_role(&mut *conn, user).await? {
        Some(role) => repo::role_head(conn, role).await?.and_then(|r| r.notify_roles),
        None => Some(Vec::new()),
    };
    Ok(NotifyScope::saved(saved))
}

/// Что может выдать не-владелец: право на все записи, только на свои или никак (ADR-0081, вопрос 230).
fn yours(ctx: &Ctx, p: Permission) -> &'static str {
    match (ctx.granted.all(p), ctx.granted.has(p)) {
        (true, _) => "all",
        (_, true) => "own",
        _ => "none",
    }
}

/// Право с этой областью шире, чем есть у вошедшего.
fn beyond(ctx: &Ctx, p: Permission, scope: &str) -> bool {
    match yours(ctx, p) {
        "all" => false,
        "own" => scope != "own",
        _ => true,
    }
}

/// Роль с правами шире своих не-владелец не назначает и не копирует; отказ называет роль и право.
pub async fn within_own(conn: &mut PgConnection, ctx: &Ctx, role_id: Uuid) -> AppResult<()> {
    if super::authz::is_owner(conn, ctx.user()?).await? {
        return Ok(());
    }
    let wider = repo::role_grants_full(conn, role_id)
        .await?
        .into_iter()
        .filter_map(|(code, scope, _)| Permission::from_code(&code).map(|p| (p, scope)))
        .find(|(p, scope)| !p.by_employee() && beyond(ctx, *p, scope));
    let Some((right, _)) = wider else {
        return Ok(());
    };
    let name = repo::role_name(conn, role_id).await?.unwrap_or_default();
    Err(AppError::Validation(i18n::t!(
        "role-wider",
        name = name,
        right = right.def().title()
    )))
}

/// Блоки Главной, которые можно выбрать для роли (ТЗ 5.3), в исходном порядке экрана.
pub const HOME_BLOCKS: &[&str] = &[
    "store_kpi",
    "profit",
    "my_sales",
    "revenue_chart",
    "now_in_store",
    "attention",
    "top_products",
    "recent_events",
];

/// Название без лишних пробелов: «Старший  кассир » и «Старший кассир» — одно и то же (ADR-0116).
fn role_name_checked(name: &str) -> AppResult<String> {
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    if name.is_empty() || name.chars().count() > 40 {
        return Err(AppError::Validation(i18n::tr("role-name-length").into()));
    }
    Ok(name)
}

/// Названия ролей магазина не повторяются (ADR-0116). Замок — до конца транзакции: две роли, созданные одновременно,
/// одинаковыми не станут.
async fn name_free(conn: &mut PgConnection, name: &str, code: &str, except: Option<Uuid>) -> AppResult<()> {
    // Так называется только роль владельца — на обоих языках, даже если он назвал её иначе.
    let of_owner = i18n::tr("role-owner-names")
        .split(", ")
        .any(|n| n == name.to_lowercase());
    if code != RoleCode::Owner.as_str() && of_owner {
        return Err(AppError::Validation(i18n::t!("role-name-of-owner", name = name)));
    }
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended('roles:' || app_tenant()::text, 0))")
        .execute(&mut *conn)
        .await?;
    if repo::role_name_taken(conn, name, except).await? {
        return Err(AppError::Validation(i18n::t!("role-exists", name = name)));
    }
    Ok(())
}

/// Роль «Владелец» переименовывает только владелец (замечание 566).
async fn may_rename(conn: &mut PgConnection, by: Uuid, code: &str) -> AppResult<()> {
    if code == RoleCode::Owner.as_str() && !super::authz::is_owner(conn, by).await? {
        return Err(AppError::Validation(i18n::tr("role-owner-name").into()));
    }
    Ok(())
}

fn unique_name(e: sqlx::Error, name: &str) -> AppError {
    match e {
        sqlx::Error::Database(d) if d.code().as_deref() == Some("23505") => {
            AppError::Validation(i18n::t!("role-exists", name = name))
        }
        e => e.into(),
    }
}

/// «+ Создать роль»: права и блоки Главной — из выбранной роли («Взять права из») или пустые (ТЗ 5.1).
pub async fn create_role(
    db: &Db,
    ctx: &Ctx,
    req: &contracts::api::CreateRoleRequest,
) -> AppResult<contracts::api::RoleDetail> {
    let by = ctx.user()?;
    let name = role_name_checked(&req.name)?;
    let name = name.as_str();
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    name_free(&mut tx, name, RoleCode::Custom.as_str(), None).await?;
    let (blocks, grants, notify, confirms) = match req.copy_from {
        Some(src) => {
            let head = repo::role_head(&mut tx, src).await?.ok_or(AppError::NotFound)?;
            within_own(&mut tx, ctx, src).await?;
            // Копия не шире своих прав: чужие роли из неё уходят.
            let own = notify_scope(&mut tx, ctx).await?;
            let copied = NotifyScope::saved(head.notify_roles);
            let notify = if copied.within(&own) { copied } else { own };
            let confirms = (
                head.denied,
                head.confirm_personal,
                head.discount_pin,
                head.discount_free_bp,
            );
            (
                head.home_blocks,
                repo::role_grants_full(&mut tx, src).await?,
                notify,
                confirms,
            )
        }
        None => (
            Vec::new(),
            Vec::new(),
            NotifyScope::default(),
            (Vec::new(), false, true, 0),
        ),
    };
    let id = Uuid::now_v7();
    if let Err(e) = sqlx::query!(
        "INSERT INTO roles (id, tenant_id, code, name, home_blocks, created_by, updated_by) VALUES ($1, $2, 'custom', $3, $4, $5, $5)",
        id,
        ctx.tenant_id,
        name,
        &blocks,
        by
    )
    .execute(&mut *tx)
    .await
    {
        return Err(unique_name(e, name));
    }
    let owner_only = |code: &str| Permission::from_code(code).is_some_and(Permission::owner_only);
    for (code, scope, pin) in grants.iter().filter(|(c, _, _)| !owner_only(c)) {
        repo::insert_role_permission(&mut tx, ctx.tenant_id, id, code, scope, *pin).await?;
    }
    if !notify.all {
        repo::set_role_notify(&mut tx, id, Some(&notify.roles)).await?;
    }
    let (denied, confirm_personal, discount_pin, discount_free) = confirms;
    repo::set_role_confirms(&mut tx, id, &denied, confirm_personal, discount_pin, discount_free).await?;
    audit::record(
        &mut tx,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: Some(by),
            device_id: ctx.device_id,
            entity: "roles",
            entity_id: id,
            action: Action::Create,
            confirmed_by: Confirmed::None,
            diff: Some(serde_json::json!({ "name": name, "copy_from": req.copy_from, "permissions": grants.len() })),
            comment: None,
        },
    )
    .await?;
    let about = serde_json::json!({ "role_id": id, "user_id": by, "created": true, "copy_from": req.copy_from });
    module_core::outbox::publish(&mut tx, ctx.tenant_id, contracts::events::RIGHTS_CHANGED, about).await?;
    tx.commit().await?;
    detail(db, ctx, id).await
}

/// Подтверждения роли после сохранения; чего в запросе нет — как было.
struct Confirms {
    denied: Vec<String>,
    personal: bool,
    discount_pin: bool,
    discount_free: i32,
}

fn confirms_of(
    head: &repo::RoleHead,
    wanted: &[&PermissionDef],
    req: &contracts::api::SaveRoleRequest,
) -> AppResult<Confirms> {
    let mut denied = req.denied.clone().unwrap_or_else(|| head.denied.clone());
    denied.retain(|c| !wanted.iter().any(|w| w.permission.code() == c));
    denied.sort();
    denied.dedup();
    if let Some(code) = denied
        .iter()
        .find(|c| !Permission::from_code(c).is_some_and(Permission::askable))
    {
        return Err(AppError::Validation(i18n::t!("role-unknown-permission", code = code)));
    }
    if head.code == RoleCode::Owner.as_str() {
        denied.clear();
    }
    let discount = Permission::PosDiscountManual.code();
    let discount_free = req.discount_free_bp.unwrap_or(head.discount_free_bp);
    if !(0..=10_000).contains(&discount_free) {
        return Err(AppError::Validation(i18n::tr("discount-percent-range").into()));
    }
    Ok(Confirms {
        denied,
        personal: req.confirm_personal.unwrap_or(head.confirm_personal),
        discount_pin: req
            .pins
            .as_ref()
            .map_or(head.discount_pin, |pins| pins.iter().any(|c| c == discount)),
        discount_free,
    })
}

/// «Сохранить роль» (ТЗ 5.1, 9.9): название, права галочками и блоки Главной; подтверждение PIN-кодом или бейджем
/// сотрудника сессии. У «Владельца» все права — их не снять; у своей роли нельзя снять «Роли и права» (иначе роли
/// некому менять). Права проверяются на сервере при каждом запросе — изменение действует сразу.
pub async fn save_role(
    db: &Db,
    ctx: &Ctx,
    role_id: Uuid,
    req: &contracts::api::SaveRoleRequest,
    now: chrono::DateTime<chrono::Utc>,
) -> AppResult<contracts::api::RoleDetail> {
    let by = ctx.user()?;
    let who =
        crate::services::confirm::confirm_by_any(db, ctx, Permission::SettingsRoles, req.confirmation.as_ref(), now)
            .await?;
    if who.user_id != by {
        return Err(AppError::Validation(i18n::tr("confirm-own-pin-or-badge").into()));
    }
    let name = role_name_checked(&req.name)?;
    let name = name.as_str();
    let mut wanted: Vec<&PermissionDef> = Vec::new();
    for code in &req.permissions {
        let def = MATRIX
            .iter()
            .find(|d| d.permission.code() == code)
            .ok_or_else(|| AppError::Validation(i18n::t!("role-unknown-permission", code = code)))?;
        // Программа прежней версии ещё присылает ручную скидку — она в карточке сотрудника (ADR-0055).
        if def.permission.by_employee() {
            continue;
        }
        if !wanted.iter().any(|w| w.permission == def.permission) {
            wanted.push(def);
        }
    }
    if let Some(b) = req.home_blocks.iter().find(|b| !HOME_BLOCKS.contains(&b.as_str())) {
        return Err(AppError::Validation(i18n::t!("role-unknown-block", b = b)));
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let head = repo::role_head(&mut tx, role_id).await?.ok_or(AppError::NotFound)?;
    if head.code != RoleCode::Owner.as_str() {
        wanted.retain(|w| !w.permission.owner_only());
    }
    let is_own = |p: Permission| req.own.iter().any(|o| o == p.code());
    for w in &wanted {
        // Право, которым негде воспользоваться, не сохраняется (ADR-0081).
        if let Some(need) = w.permission.requires()
            && (is_own(need) || !wanted.iter().any(|x| x.permission == need))
        {
            return Err(AppError::Validation(if is_own(need) {
                i18n::t!("role-right-needs-all", right = w.title(), needs = need.def().title())
            } else {
                i18n::t!("role-right-needs", right = w.title(), needs = need.def().title())
            }));
        }
    }
    let notify_was = NotifyScope::saved(head.notify_roles.clone());
    let notify = req
        .notify
        .as_ref()
        .filter(|n| head.code != RoleCode::Owner.as_str() && **n != notify_was);
    if let Some(n) = notify {
        let own = notify_scope(&mut tx, ctx).await?;
        // Роли, которых у вошедшего нет, остаются как были (ADR-0081, вопрос 230).
        let added = NotifyScope {
            all: n.all,
            roles: n.roles.iter().copied().filter(|r| !notify_was.has(*r)).collect(),
        };
        if !notify_was.all && !added.within(&own) {
            return Err(AppError::Validation(i18n::tr("role-notify-beyond").into()));
        }
        if !n.all && n.roles.is_empty() && wanted.iter().any(|w| w.permission == Permission::SettingsNotify) {
            return Err(AppError::Validation(i18n::tr("role-notify-empty").into()));
        }
    }
    let home_blocks: Vec<String> = req
        .home_blocks
        .iter()
        // «Прибыль и маржа» на Главной — только с правом видеть прибыль.
        .filter(|b| *b != "profit" || wanted.iter().any(|w| w.permission == Permission::HomeProfit))
        .cloned()
        .collect();
    let old = repo::role_grants_full(&mut tx, role_id).await?;
    // Программа прежней версии этих прав не знает — у роли они остаются как были (ADR-0119).
    if req.pins.is_none() {
        for p in [Permission::PosCashOut, Permission::PosLineRemove] {
            let had = old.iter().any(|(c, _, _)| c == p.code());
            if had && !wanted.iter().any(|w| w.permission == p) {
                wanted.push(p.def());
            }
        }
    }
    let confirms = confirms_of(&head, &wanted, req)?;
    let changed = old.len() != wanted.len()
        || wanted
            .iter()
            .any(|w| !old.iter().any(|(c, _, _)| c == w.permission.code()));
    if head.code == RoleCode::Owner.as_str() && changed {
        return Err(AppError::Validation(i18n::tr("role-owner-all").into()));
    }
    // Не-владелец добавляет только то, что есть у него; прежние права роли остаются (ADR-0081, вопрос 230).
    if !super::authz::is_owner(&mut tx, by).await? {
        for w in &wanted {
            let p = w.permission;
            let scope = if w.scoped() && is_own(p) { "own" } else { "all" };
            let kept = old
                .iter()
                .any(|(c, s, _)| c == p.code() && (s != "own" || !w.scoped() || scope == "own"));
            if !kept && beyond(ctx, p, scope) {
                return Err(AppError::Validation(if ctx.granted.has(p) {
                    i18n::t!("role-right-beyond-all", right = w.title())
                } else {
                    i18n::t!("role-right-beyond", right = w.title())
                }));
            }
        }
    }
    let own = repo::user_role(&mut tx, by).await? == Some(role_id);
    if own && !wanted.iter().any(|w| w.permission == Permission::SettingsRoles) {
        return Err(AppError::Validation(i18n::tr("role-own-roles-right").into()));
    }
    if head.name != name {
        may_rename(&mut tx, by, &head.code).await?;
        name_free(&mut tx, name, &head.code, Some(role_id)).await?;
    }
    if head.name != name
        && let Err(e) = repo::rename_role(&mut tx, role_id, name, Some(by)).await
    {
        return Err(unique_name(e, name));
    }
    repo::delete_role_permissions(&mut tx, role_id).await?;
    for w in &wanted {
        let code = w.permission.code();
        // Было у роли — область и «PIN» сохраняются; новое право — «PIN» и область по матрице 5.2 (как у владельца).
        let (scope, pin) = old
            .iter()
            .find(|(c, _, _)| c == code)
            .map(|(_, s, p)| (s.clone(), *p))
            .unwrap_or_else(|| (w.owner.scope().to_owned(), w.owner.require_pin()));
        // «PIN-код» — как выбрано у роли (ADR-0119).
        let pin = match &req.pins {
            Some(pins) if w.permission.confirmable() => pins.iter().any(|c| c == code),
            _ => pin,
        };
        // Область «свои / все» — как выбрал владелец на экране роли (замечание 31 к b1.6).
        let scope = if w.scoped() {
            if req.own.iter().any(|o| o == code) {
                "own".to_owned()
            } else {
                "all".to_owned()
            }
        } else {
            scope
        };
        repo::insert_role_permission(&mut tx, ctx.tenant_id, role_id, code, &scope, pin).await?;
    }
    repo::set_role_home_blocks(&mut tx, role_id, &home_blocks, by).await?;
    repo::set_role_confirms(
        &mut tx,
        role_id,
        &confirms.denied,
        confirms.personal,
        confirms.discount_pin,
        confirms.discount_free,
    )
    .await?;
    if let Some(n) = notify {
        repo::set_role_notify(&mut tx, role_id, (!n.all).then_some(n.roles.as_slice())).await?;
    }
    let added: Vec<&str> = wanted
        .iter()
        .map(|w| w.permission.code())
        .filter(|c| !old.iter().any(|(o, _, _)| o == c))
        .collect();
    let removed: Vec<&str> = old
        .iter()
        .map(|(c, _, _)| c.as_str())
        .filter(|c| !wanted.iter().any(|w| w.permission.code() == *c))
        .collect();
    // Область «все» ↔ «только свои» у прежнего права — тоже изменение прав (замечание 571).
    let rescoped = |to: &str| -> Vec<&str> {
        wanted
            .iter()
            .filter(|w| w.scoped() && is_own(w.permission) == (to == "own"))
            .map(|w| w.permission.code())
            .filter(|c| old.iter().any(|(o, s, _)| o == c && s != to))
            .collect()
    };
    let (narrowed, widened) = (rescoped("own"), rescoped("all"));
    // Где стали и где перестали спрашивать PIN-код — для журнала.
    let pins = |on: bool| -> Vec<&str> {
        let Some(pins) = &req.pins else { return Vec::new() };
        let turned = |code: &str, was: bool| was != on && pins.iter().any(|c| c == code) == on;
        let mut list: Vec<&str> = old
            .iter()
            .filter(|(c, _, was)| {
                turned(c, *was)
                    && Permission::from_code(c).is_some_and(Permission::confirmable)
                    && !removed.contains(&c.as_str())
            })
            .map(|(c, _, _)| c.as_str())
            .collect();
        if head.discount_pin != on && confirms.discount_pin == on {
            list.push(Permission::PosDiscountManual.code());
        }
        list
    };
    let (pin_on, pin_off) = (pins(true), pins(false));
    if [&added, &removed, &narrowed, &widened].iter().any(|l| !l.is_empty()) {
        let about = serde_json::json!({ "role_id": role_id, "user_id": by, "added": added, "removed": removed,
            "narrowed": narrowed, "widened": widened });
        module_core::outbox::publish(&mut tx, ctx.tenant_id, contracts::events::RIGHTS_CHANGED, about).await?;
    }
    audit::record(
        &mut tx,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: Some(by),
            device_id: ctx.device_id,
            entity: "roles",
            entity_id: role_id,
            action: Action::Update,
            confirmed_by: who.by,
            diff: Some(serde_json::json!({
                "name": [head.name, name],
                "added": added,
                "removed": removed,
                "narrowed": narrowed,
                "widened": widened,
                "home_blocks": [head.home_blocks, home_blocks],
                "pin_on": pin_on,
                "pin_off": pin_off,
                "denied": [head.denied, confirms.denied],
                "confirm_personal": [head.confirm_personal, confirms.personal],
                "discount_free_bp": [head.discount_free_bp, confirms.discount_free],
                "notify": notify.map(|n| [&notify_was, n]),
            })),
            comment: None,
        },
    )
    .await?;
    tx.commit().await?;
    detail(db, ctx, role_id).await
}

/// «Удалить роль» (замечание 47 к b1.2): только своя роль магазина и только без сотрудников; встроенные роли
/// не удаляются. Подтверждение — PIN-кодом или бейджем сотрудника сессии, как при сохранении.
pub async fn delete_role(
    db: &Db,
    ctx: &Ctx,
    role_id: Uuid,
    req: &contracts::api::DeleteRoleRequest,
    now: chrono::DateTime<chrono::Utc>,
) -> AppResult<()> {
    let by = ctx.user()?;
    let who =
        crate::services::confirm::confirm_by_any(db, ctx, Permission::SettingsRoles, req.confirmation.as_ref(), now)
            .await?;
    if who.user_id != by {
        return Err(AppError::Validation(i18n::tr("confirm-own-pin-or-badge").into()));
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let head = repo::role_head(&mut tx, role_id).await?.ok_or(AppError::NotFound)?;
    if head.code != "custom" {
        return Err(AppError::Validation(i18n::tr("role-builtin-delete").into()));
    }
    let users = repo::role_users(&mut tx, role_id).await?;
    if !users.is_empty() {
        // Кто именно: сотрудника с закрытым доступом в списке роли не видно (замечание 637).
        let names: Vec<String> = users
            .iter()
            .map(|(first, last, closed)| {
                let name = super::display_name(first, last.as_deref());
                if *closed {
                    i18n::t!("role-user-closed", name = name)
                } else {
                    name
                }
            })
            .collect();
        return Err(AppError::Validation(i18n::t!("role-in-use", users = names.join(", "))));
    }
    let grants = repo::role_grants_full(&mut tx, role_id).await?;
    repo::delete_role(&mut tx, role_id).await?;
    audit::record(
        &mut tx,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: Some(by),
            device_id: ctx.device_id,
            entity: "roles",
            entity_id: role_id,
            action: Action::Delete,
            confirmed_by: who.by,
            diff: Some(serde_json::json!({ "name": head.name, "permissions": grants.len() })),
            comment: None,
        },
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Новое название роли, в том числе встроенной (Настройки › Роли и права); права не меняются.
pub async fn rename(db: &Db, ctx: &Ctx, role_id: Uuid, name: &str) -> AppResult<()> {
    let by = ctx.user()?;
    let name = role_name_checked(name)?;
    let name = name.as_str();
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let head = repo::role_head(&mut tx, role_id).await?.ok_or(AppError::NotFound)?;
    let old = head.name;
    if old == name {
        return Ok(());
    }
    may_rename(&mut tx, by, &head.code).await?;
    name_free(&mut tx, name, &head.code, Some(role_id)).await?;
    match repo::rename_role(&mut tx, role_id, name, Some(by)).await {
        Ok(true) => {}
        Ok(false) => return Err(AppError::NotFound),
        Err(sqlx::Error::Database(d)) if d.code().as_deref() == Some("23505") => {
            return Err(AppError::Validation(i18n::t!("role-exists", name = name)));
        }
        Err(e) => return Err(e.into()),
    }
    audit::record(
        &mut tx,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: Some(by),
            device_id: ctx.device_id,
            entity: "roles",
            entity_id: role_id,
            action: Action::Update,
            confirmed_by: Confirmed::None,
            diff: Some(serde_json::json!({ "name": [old, name] })),
            comment: None,
        },
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn home_blocks_follow_5_3() {
        assert!(home_blocks(RoleCode::Owner).contains(&"profit".to_owned()));
        assert!(!home_blocks(RoleCode::Owner).contains(&"my_sales".to_owned()));
        assert!(!home_blocks(RoleCode::Manager).contains(&"profit".to_owned()));
        assert_eq!(
            home_blocks(RoleCode::Seller),
            vec!["my_sales", "attention", "now_in_store"]
        );
        assert!(home_blocks(RoleCode::Custom).is_empty());
    }
}
