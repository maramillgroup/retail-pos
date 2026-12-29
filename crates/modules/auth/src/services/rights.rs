//! Действия в кассе у одного сотрудника (ADR-0119): карточка меняет для него значения роли.

use contracts::staff::EmployeeRight;
use contracts::{Permission, RoleCode};
use platform::{AppError, AppResult, Ctx};
use sqlx::PgConnection;
use uuid::Uuid;

/// Что показывает карточка, в этом порядке.
const IN_CARD: [Permission; 5] = [
    Permission::PosReturn,
    Permission::PosDiscountManual,
    Permission::PosCashInOut,
    Permission::PosCashOut,
    Permission::PosSellNoStock,
];
const ALLOW: &str = "allow";
const ASK: &str = "ask";
const DENY: &str = "deny";
/// Наибольший предел возврата — как у суммы документа.
const RETURN_MAX: i64 = 10_000_000_000;

#[derive(sqlx::FromRow)]
struct Saved {
    role_code: String,
    granted: Vec<String>,
    denied: Vec<String>,
    rights: serde_json::Value,
    discount_max_bp: Option<i32>,
    return_max: Option<i64>,
}

async fn saved(conn: &mut PgConnection, user_id: Uuid) -> AppResult<Saved> {
    sqlx::query_as(
        "SELECT r.code AS role_code, coalesce(r.denied, '{}') AS denied, coalesce(u.rights, '{}') AS rights,
                ARRAY(SELECT p.permission FROM role_permissions p WHERE p.role_id = r.id) AS granted,
                u.discount_max_bp, u.return_max
         FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1",
    )
    .bind(user_id)
    .fetch_optional(conn)
    .await?
    .ok_or(AppError::NotFound)
}

impl Saved {
    fn owner(&self) -> bool {
        self.role_code == RoleCode::Owner.as_str()
    }

    /// Как у роли, без карточки. У скидки права роли нет: пока предел не задан — с разрешением.
    fn by_role(&self, p: Permission) -> &'static str {
        if self.granted.iter().any(|c| c == p.code()) {
            ALLOW
        } else if self.denied.iter().any(|c| c == p.code()) {
            DENY
        } else {
            ASK
        }
    }

    fn mode(&self, p: Permission) -> &'static str {
        if p.by_employee() && self.discount_max_bp.is_some() {
            return ALLOW;
        }
        match self.rights.get(p.code()).and_then(|v| v.as_str()) {
            Some(ALLOW) if !p.by_employee() => ALLOW,
            Some(ASK) => ASK,
            Some(DENY) => DENY,
            _ => self.by_role(p),
        }
    }

    fn max(&self, p: Permission) -> Option<i64> {
        match p {
            _ if self.mode(p) != ALLOW => None,
            Permission::PosDiscountManual => self.discount_max_bp.map(i64::from),
            Permission::PosReturn => self.return_max,
            _ => None,
        }
    }
}

pub async fn of_employee(conn: &mut PgConnection, user_id: Uuid) -> AppResult<Vec<EmployeeRight>> {
    let s = saved(conn, user_id).await?;
    Ok(IN_CARD
        .iter()
        .map(|p| EmployeeRight {
            code: p.code().to_owned(),
            mode: s.mode(*p).to_owned(),
            max: s.max(*p),
        })
        .collect())
}

fn refuse<T>(text: &str) -> AppResult<T> {
    Err(AppError::Validation(text.into()))
}

/// Задать действие сотруднику. Возвращает прежнее значение; совпало с ролью — отдельного значения у сотрудника нет, и
/// дальше оно меняется вместе с ролью.
pub async fn set_for_employee(
    conn: &mut PgConnection,
    ctx: &Ctx,
    user_id: Uuid,
    want: &EmployeeRight,
) -> AppResult<EmployeeRight> {
    let by = ctx.user()?;
    let Some(p) = IN_CARD.iter().copied().find(|p| p.code() == want.code) else {
        return refuse(i18n::tr("staff-right-unknown"));
    };
    let Some(mode) = [ALLOW, ASK, DENY].into_iter().find(|m| *m == want.mode) else {
        return refuse(i18n::tr("staff-right-unknown"));
    };
    let s = saved(&mut *conn, user_id).await?;
    let by_owner = super::authz::is_owner(&mut *conn, by).await?;
    if s.owner() && (!by_owner || mode != ALLOW) {
        return refuse(i18n::tr("staff-right-owner"));
    }
    // Право менять карточки не поднимает права самому себе.
    if user_id == by && !by_owner {
        return refuse(i18n::tr("staff-right-self"));
    }
    let max = want.max.filter(|_| mode == ALLOW);
    match p {
        Permission::PosDiscountManual if mode == ALLOW && !max.is_some_and(|m| (1..=10_000).contains(&m)) => {
            return refuse(i18n::tr("staff-discount-range"));
        }
        Permission::PosReturn if max.is_some_and(|m| !(1..=RETURN_MAX).contains(&m)) => {
            return refuse(i18n::tr("staff-return-range"));
        }
        _ => {}
    }
    // Не больше, чем есть у того, кто меняет (ADR-0081).
    if !by_owner && mode == ALLOW {
        let mine = saved(&mut *conn, by).await?;
        let above = mine.max(p).is_some_and(|m| max.is_none_or(|w| w > m));
        if mine.mode(p) != ALLOW || above {
            return refuse(i18n::tr("staff-right-beyond"));
        }
    }
    let was = EmployeeRight {
        code: p.code().to_owned(),
        mode: s.mode(p).to_owned(),
        max: s.max(p),
    };
    let same = mode == s.by_role(p) || (p.by_employee() && mode == ALLOW);
    sqlx::query(
        "UPDATE users
         SET rights = CASE WHEN $3::text IS NULL THEN coalesce(rights, '{}') - $2
                           ELSE coalesce(rights, '{}') || jsonb_build_object($2::text, $3) END,
             discount_max_bp = CASE WHEN $4 THEN $5::bigint::integer ELSE discount_max_bp END,
             return_max = CASE WHEN $6 THEN $5 ELSE return_max END,
             updated_at = now(), updated_by = $7, version = version + 1
         WHERE id = $1",
    )
    .bind(user_id)
    .bind(p.code())
    .bind((!same).then_some(mode))
    .bind(p == Permission::PosDiscountManual)
    .bind(max)
    .bind(p == Permission::PosReturn)
    .bind(by)
    .execute(conn)
    .await?;
    Ok(was)
}
