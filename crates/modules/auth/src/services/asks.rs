//! Запрос разрешения на телефон (ADR-0121): сотрудник без права просит, отвечает первый из тех, кому это разрешено.
//! Спрашивает и отвечает сервер учёта; компьютеру приходит ответ, и действие проходит на нём, как с PIN-кодом рядом.

use chrono::{DateTime, Duration, SecondsFormat, Utc};
use contracts::Permission;
use contracts::api::{AskAnswer, AskInput, AskLine, AskView, Confirmation};
use module_core::audit::{self, Action, Confirmed};
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::PgConnection;
use uuid::Uuid;

use super::confirm::{Confirmer, own};
use super::display_name;
use crate::repo;

/// Сколько минут ждут ответа.
pub const WAIT_MINUTES: i64 = 5;
/// Сколько минут после ответа им можно воспользоваться.
const USE_MINUTES: i64 = 10;
/// Строк в запросе и длина строки: на экране телефона больше не нужно.
const MAX_LINES: usize = 20;
const MAX_TEXT: usize = 200;

const WAITING: &str = "waiting";
const ALLOWED: &str = "allowed";
const REFUSED: &str = "refused";
const CANCELLED: &str = "cancelled";
const EXPIRED: &str = "expired";

#[derive(sqlx::FromRow)]
struct Row {
    id: Uuid,
    device_id: Uuid,
    asked_by: Uuid,
    permission: String,
    title: String,
    lines: sqlx::types::Json<Vec<AskLine>>,
    amount: Option<i64>,
    percent_bp: Option<i32>,
    asked_at: DateTime<Utc>,
    status: String,
    decided_by: Option<Uuid>,
    decided_via: Option<String>,
    decided_at: Option<DateTime<Utc>>,
}

impl Row {
    fn status(&self, now: DateTime<Utc>) -> &str {
        if self.status == WAITING && self.asked_at + Duration::minutes(WAIT_MINUTES) <= now {
            EXPIRED
        } else {
            &self.status
        }
    }

    fn permission(&self) -> AppResult<Permission> {
        Permission::from_code(&self.permission).ok_or_else(|| AppError::Validation(i18n::tr("ask-kind").into()))
    }
}

async fn row(conn: &mut PgConnection, id: Uuid, lock: bool) -> AppResult<Option<Row>> {
    let sql = format!(
        "SELECT id, device_id, asked_by, permission, title, lines, amount, percent_bp, asked_at, status, decided_by,
                      decided_via, decided_at
         FROM permission_asks WHERE id = $1 {}",
        if lock { "FOR UPDATE" } else { "" }
    );
    Ok(sqlx::query_as(&sql).bind(id).fetch_optional(conn).await?)
}

fn refuse(text: impl Into<String>) -> AppError {
    AppError::Validation(text.into())
}

async fn name(conn: &mut PgConnection, user_id: Uuid) -> AppResult<String> {
    Ok(repo::user_profile(conn, user_id)
        .await?
        .map(|u| display_name(&u.first_name, u.last_name.as_deref()))
        .unwrap_or_default())
}

/// Кому это разрешено: право есть, и предел сотрудника не меньше. Сам просящий — нет.
async fn who_may(
    conn: &mut PgConnection,
    permission: Permission,
    asked_by: Uuid,
    amount: Option<i64>,
    percent_bp: Option<i32>,
) -> AppResult<Vec<(Uuid, String)>> {
    let people = repo::confirm_people(&mut *conn, &[permission.code()]).await?;
    let mut to = Vec::new();
    for p in people.into_iter().filter(|p| p.id != asked_by && !p.rights.is_empty()) {
        let enough = match permission {
            Permission::PosReturn => repo::return_max(&mut *conn, p.id)
                .await?
                .is_none_or(|max| amount.is_none_or(|a| a <= max)),
            Permission::PosDiscountManual => repo::discount_max_bp(&mut *conn, p.id)
                .await?
                .is_some_and(|max| percent_bp.is_none_or(|a| a <= max)),
            _ => true,
        };
        if enough {
            to.push((p.id, display_name(&p.first_name, p.last_name.as_deref())));
        }
    }
    Ok(to)
}

async fn view_of(conn: &mut PgConnection, r: Row, now: DateTime<Utc>) -> AppResult<AskView> {
    let at = |t: DateTime<Utc>| t.to_rfc3339_opts(SecondsFormat::Secs, true);
    let to = who_may(&mut *conn, r.permission()?, r.asked_by, r.amount, r.percent_bp).await?;
    let device: Option<String> = sqlx::query_scalar("SELECT name FROM devices WHERE id = $1")
        .bind(r.device_id)
        .fetch_optional(&mut *conn)
        .await?;
    let decided_by = match r.decided_by {
        Some(id) => Some(name(&mut *conn, id).await?),
        None => None,
    };
    Ok(AskView {
        status: r.status(now).to_owned(),
        id: r.id,
        asked_by: name(&mut *conn, r.asked_by).await?,
        device: device.unwrap_or_default(),
        asked_at: at(r.asked_at),
        to: to.into_iter().map(|(_, n)| n).collect(),
        decided_by,
        decided_by_id: r.decided_by,
        decided_via: r.decided_via,
        decided_at: r.decided_at.map(at),
        permission: r.permission,
        title: r.title,
        lines: r.lines.0,
        amount: r.amount,
    })
}

/// Сотрудник, который работает на этом компьютере. Вошёл он там — PIN-кодом, бейджем, без связи или в «Проверке без
/// PIN-кодов», — и сервер учёта об этом входе может не знать (замечание 1301). Так только спрашивают, смотрят и отменяют:
/// отвечают под своим входом и со своим кодом.
pub async fn on_computer(db: &Db, ctx: Ctx, user_id: Uuid) -> AppResult<Ctx> {
    let device = ctx.device()?.device_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    if module_core::devices::is_phone(&mut tx, device).await? {
        return Err(AppError::NotFound);
    }
    super::devices::employee(&mut tx, user_id).await?;
    super::devices::may_enter(&mut tx, device, user_id).await?;
    tx.commit().await?;
    Ok(Ctx {
        user_id: Some(user_id),
        ..ctx
    })
}

/// Спросить всех, кому это разрешено.
pub async fn ask(db: &Db, ctx: &Ctx, req: &AskInput) -> AppResult<AskView> {
    let user = ctx.user()?;
    let permission = Permission::from_code(&req.permission)
        .filter(|p| p.askable())
        .ok_or_else(|| refuse(i18n::tr("ask-kind")))?;
    let long = |t: &str| t.chars().count() > MAX_TEXT;
    if req.title.trim().is_empty()
        || long(&req.title)
        || req.lines.len() > MAX_LINES
        || req.lines.iter().any(|l| long(&l.label) || long(&l.value))
        || req.amount.is_some_and(|a| a < 0)
        || req.percent_bp.is_some_and(|p| p < 0)
    {
        return Err(refuse(i18n::tr("ask-kind")));
    }
    let now = Utc::now();
    let device = ctx.device()?.device_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    if repo::denied(&mut tx, user)
        .await?
        .iter()
        .any(|c| c == permission.code())
    {
        return Err(refuse(i18n::tr("confirm-denied")));
    }
    let to = who_may(&mut tx, permission, user, req.amount, req.percent_bp).await?;
    if to.is_empty() {
        return Err(refuse(i18n::tr("ask-nobody")));
    }
    let added = sqlx::query(
        "INSERT INTO permission_asks (id, tenant_id, device_id, asked_by, permission, title, lines, amount, percent_bp, asked_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT (id) DO NOTHING",
    )
    .bind(req.id)
    .bind(ctx.tenant_id)
    .bind(device)
    .bind(user)
    .bind(permission.code())
    .bind(req.title.trim())
    .bind(sqlx::types::Json(&req.lines))
    .bind(req.amount)
    .bind(req.percent_bp)
    .bind(now)
    .execute(&mut *tx)
    .await?
    .rows_affected()
        > 0;
    if added {
        let to: Vec<Uuid> = to.iter().map(|(id, _)| *id).collect();
        let about = serde_json::json!({ "ask_id": req.id, "to": to });
        module_core::outbox::publish(&mut tx, ctx.tenant_id, contracts::events::PERMISSION_ASKED, about).await?;
        let diff = serde_json::json!({
            "event": "ask", "permission": permission.code(), "amount": req.amount, "percent_bp": req.percent_bp,
            "title": req.title.trim(),
        });
        log(&mut tx, ctx, req.id, Action::Create, Confirmed::None, diff).await?;
    }
    let r = own_row(&mut tx, ctx, req.id).await?;
    let v = view_of(&mut tx, r, now).await?;
    tx.commit().await?;
    Ok(v)
}

/// Запрос этого сотрудника с этого устройства.
async fn own_row(conn: &mut PgConnection, ctx: &Ctx, id: Uuid) -> AppResult<Row> {
    let (user, device) = (ctx.user()?, ctx.device()?.device_id);
    row(conn, id, true)
        .await?
        .filter(|r| r.asked_by == user && r.device_id == device)
        .ok_or_else(|| refuse(i18n::tr("ask-not-found")))
}

/// Видят тот, кто спросил, и те, кому это разрешено.
pub async fn get(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<AskView> {
    let user = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let r = row(&mut tx, id, false)
        .await?
        .ok_or_else(|| refuse(i18n::tr("ask-not-found")))?;
    let mine = r.asked_by == user
        || r.decided_by == Some(user)
        || who_may(&mut tx, r.permission()?, r.asked_by, r.amount, r.percent_bp)
            .await?
            .iter()
            .any(|(id, _)| *id == user);
    if !mine {
        return Err(refuse(i18n::tr("ask-no-right")));
    }
    let v = view_of(&mut tx, r, Utc::now()).await?;
    tx.commit().await?;
    Ok(v)
}

/// Больше не нужно: окно закрыли или продают без этого.
pub async fn cancel(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<()> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let r = own_row(&mut tx, ctx, id).await?;
    if r.status == WAITING {
        decide(&mut tx, ctx, id, CANCELLED, None).await?;
        let diff = serde_json::json!({
            "event": "ask_cancel", "permission": r.permission, "amount": r.amount, "title": r.title,
        });
        log(&mut tx, ctx, id, Action::Delete, Confirmed::None, diff).await?;
    }
    tx.commit().await?;
    Ok(())
}

async fn decide(conn: &mut PgConnection, ctx: &Ctx, id: Uuid, status: &str, by: Option<Confirmer>) -> AppResult<()> {
    sqlx::query(
        "UPDATE permission_asks SET status = $2, decided_by = $3, decided_via = $4, decided_at = $5 WHERE id = $1",
    )
    .bind(id)
    .bind(status)
    .bind(by.map(|b| b.user_id))
    .bind(by.map(|b| b.by.as_str()))
    .bind(Utc::now())
    .execute(&mut *conn)
    .await?;
    let about = serde_json::json!({ "ask_id": id });
    module_core::outbox::publish(conn, ctx.tenant_id, contracts::events::PERMISSION_ANSWERED, about)
        .await
        .map(|_| ())
}

async fn log(
    conn: &mut PgConnection,
    ctx: &Ctx,
    id: Uuid,
    action: Action,
    confirmed_by: Confirmed,
    diff: serde_json::Value,
) -> AppResult<()> {
    audit::record(
        conn,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: ctx.user_id,
            device_id: ctx.device_id,
            entity: "permission_asks",
            entity_id: id,
            action,
            confirmed_by,
            diff: Some(diff),
            comment: None,
        },
    )
    .await
}

/// Ответ: действует первый. Разрешают всегда со своим подтверждением, отклоняют без него.
pub async fn answer(db: &Db, ctx: &Ctx, id: Uuid, req: &AskAnswer) -> AppResult<AskView> {
    let user = ctx.user()?;
    let now = Utc::now();
    let by = if req.allow {
        own(db, ctx, req.confirmation.as_ref(), now).await?
    } else {
        Confirmer {
            by: Confirmed::None,
            user_id: user,
        }
    };
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let r = row(&mut tx, id, true)
        .await?
        .ok_or_else(|| refuse(i18n::tr("ask-not-found")))?;
    let may = who_may(&mut tx, r.permission()?, r.asked_by, r.amount, r.percent_bp).await?;
    if !may.iter().any(|(id, _)| *id == user) {
        return Err(refuse(i18n::tr("ask-no-right")));
    }
    match r.status(now) {
        WAITING => {}
        CANCELLED => return Err(refuse(i18n::tr("ask-cancelled"))),
        EXPIRED => return Err(refuse(i18n::tr("ask-expired"))),
        _ => {
            let first = match r.decided_by {
                Some(id) => name(&mut tx, id).await?,
                None => String::new(),
            };
            return Err(AppError::Validation(i18n::t!("ask-answered", name = first)));
        }
    }
    decide(&mut tx, ctx, id, if req.allow { ALLOWED } else { REFUSED }, Some(by)).await?;
    let diff = serde_json::json!({
        "allow": req.allow, "permission": r.permission, "amount": r.amount, "asked_by": r.asked_by, "title": r.title,
    });
    log(&mut tx, ctx, id, Action::Update, by.by, diff).await?;
    let r = row(&mut tx, id, false)
        .await?
        .ok_or_else(|| refuse(i18n::tr("ask-not-found")))?;
    let v = view_of(&mut tx, r, now).await?;
    tx.commit().await?;
    Ok(v)
}

/// Кто разрешил это действие. Пользуются ответом один раз — [`spend`] в транзакции самого действия.
pub(super) async fn allowed(
    conn: &mut PgConnection,
    ctx: &Ctx,
    id: Uuid,
    permission: Permission,
    now: DateTime<Utc>,
) -> AppResult<Confirmer> {
    let r = own_row(conn, ctx, id).await?;
    match (r.status(now), r.decided_by, r.decided_at) {
        _ if r.permission != permission.code() => Err(refuse(i18n::tr("ask-not-found"))),
        (ALLOWED, Some(user_id), Some(at)) if at + Duration::minutes(USE_MINUTES) > now => Ok(Confirmer {
            by: if r.decided_via.as_deref() == Some(Confirmed::Badge.as_str()) {
                Confirmed::Badge
            } else {
                Confirmed::Pin
            },
            user_id,
        }),
        _ => Err(refuse(i18n::tr("ask-expired"))),
    }
}

/// Действие, которое разрешили с телефона, проведено на `amount`: второй раз этим ответом не воспользоваться, больше
/// разрешённого не провести. Другое подтверждение — ничего не меняет.
pub async fn spend(conn: &mut PgConnection, confirmation: Option<&Confirmation>, amount: Option<i64>) -> AppResult<()> {
    let Some(Confirmation::Asked { ask }) = confirmation else {
        return Ok(());
    };
    let limit: Option<Option<i64>> = sqlx::query_scalar(
        "UPDATE permission_asks SET used_at = now() WHERE id = $1 AND used_at IS NULL RETURNING amount",
    )
    .bind(ask)
    .fetch_optional(conn)
    .await?;
    match limit {
        None => Err(refuse(i18n::tr("ask-expired"))),
        Some(Some(max)) if amount.is_none_or(|a| a > max) => Err(refuse(i18n::tr("ask-less"))),
        Some(_) => Ok(()),
    }
}

/// Ответ сервера учёта — на компьютере, который спрашивал: действие проводит он.
pub async fn keep(conn: &mut PgConnection, ctx: &Ctx, a: &AskView) -> AppResult<()> {
    let at = |t: Option<&str>| {
        t.and_then(|t| DateTime::parse_from_rfc3339(t).ok())
            .map(|t| t.with_timezone(&Utc))
    };
    if a.status != ALLOWED {
        return Ok(());
    }
    sqlx::query(
        "INSERT INTO permission_asks (id, tenant_id, device_id, asked_by, permission, title, amount, asked_at, status,
                                      decided_by, decided_via, decided_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'allowed', $9, $10, $11) ON CONFLICT (id) DO NOTHING",
    )
    .bind(a.id)
    .bind(ctx.tenant_id)
    .bind(ctx.device()?.device_id)
    .bind(ctx.user()?)
    .bind(&a.permission)
    .bind(&a.title)
    .bind(a.amount)
    .bind(at(Some(&a.asked_at)))
    .bind(a.decided_by_id)
    .bind(&a.decided_via)
    .bind(at(a.decided_at.as_deref()))
    .execute(conn)
    .await?;
    Ok(())
}
