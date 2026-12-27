//! Кому и когда приходит событие (ADR-0102): настройка — одна на магазин, получатели — «Все», роли и отдельные
//! сотрудники.

use contracts::RoleCode;
use contracts::notify::{EventDef, Freq};
use platform::AppResult;
use sqlx::{FromRow, PgConnection};
use uuid::Uuid;

/// Настройка события в магазине.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Setup {
    pub freq: Freq,
    pub till: bool,
    pub everyone: bool,
    pub roles: Vec<Uuid>,
    pub users: Vec<Uuid>,
    pub threshold: Option<i64>,
}

impl Setup {
    pub fn includes(&self, role: Uuid, user: Uuid) -> bool {
        self.everyone || self.roles.contains(&role) || self.users.contains(&user)
    }
}

#[derive(FromRow)]
struct Saved {
    event: String,
    threshold: Option<i64>,
    freq: Option<String>,
    till: Option<bool>,
    everyone: Option<bool>,
    roles: Option<Vec<Uuid>>,
    users: Option<Vec<Uuid>>,
}

/// Настройка роли до ADR-0102.
#[derive(FromRow)]
struct RoleRule {
    role_id: Uuid,
    event: String,
    freq: String,
    till: bool,
}

/// Настройки событий магазина.
pub(crate) struct Setups {
    saved: Vec<Saved>,
    rules: Vec<RoleRule>,
    roles: Vec<(Uuid, String)>,
}

pub(crate) async fn load(conn: &mut PgConnection) -> AppResult<Setups> {
    Ok(Setups {
        saved: sqlx::query_as("SELECT event, threshold, freq, till, everyone, roles, users FROM notify_events")
            .fetch_all(&mut *conn)
            .await?,
        rules: sqlx::query_as("SELECT role_id, event, freq, till FROM notify_rules")
            .fetch_all(&mut *conn)
            .await?,
        roles: sqlx::query_as(
            "SELECT id, code FROM roles
             ORDER BY CASE code WHEN 'owner' THEN 0 WHEN 'manager' THEN 1 WHEN 'seller' THEN 2 ELSE 3 END, created_at",
        )
        .fetch_all(&mut *conn)
        .await?,
    })
}

impl Setups {
    pub fn of(&self, def: &EventDef) -> Setup {
        let saved = self.saved.iter().find(|s| s.event == def.code);
        let threshold = saved.and_then(|s| s.threshold);
        if let Some(s) = saved
            && let (Some(freq), Some(everyone)) = (s.freq.as_deref().and_then(Freq::parse), s.everyone)
        {
            return Setup {
                freq,
                till: s.till.unwrap_or(false) && def.till,
                everyone,
                roles: s.roles.clone().unwrap_or_default(),
                users: s.users.clone().unwrap_or_default(),
                threshold,
            };
        }
        Setup {
            threshold,
            ..self.by_roles(def)
        }
    }

    /// Событие ещё не меняли: получают роли, у которых оно было включено.
    fn by_roles(&self, def: &EventDef) -> Setup {
        let on: Vec<(Uuid, Freq, bool)> = self
            .roles
            .iter()
            .filter_map(|(id, code)| {
                let (freq, till) = self.role_rule(def, *id, code);
                (freq != Freq::Off).then_some((*id, freq, till))
            })
            .collect();
        let owner = self.roles.iter().find(|(_, c)| c == RoleCode::Owner.as_str());
        Setup {
            freq: on.first().map_or(Freq::Off, |(_, f, _)| *f),
            till: def.till && on.iter().any(|(_, _, t)| *t),
            everyone: !on.is_empty() && on.len() == self.roles.len(),
            roles: if on.is_empty() {
                owner.map(|(id, _)| *id).into_iter().collect()
            } else {
                on.iter().map(|(id, _, _)| *id).collect()
            },
            users: Vec::new(),
            threshold: None,
        }
    }

    fn role_rule(&self, def: &EventDef, id: Uuid, code: &str) -> (Freq, bool) {
        self.rules
            .iter()
            .find(|r| r.role_id == id && r.event == def.code)
            .and_then(|r| Freq::parse(&r.freq).map(|f| (f, r.till)))
            .unwrap_or_else(|| {
                let rule = def.rule(code);
                (rule.freq, rule.places.till)
            })
    }
}

/// Роль создана по образцу другой: уведомления у неё те же, что у образца.
pub(crate) async fn copy_role(conn: &mut PgConnection, role: Uuid, from: Uuid) -> AppResult<()> {
    let all = load(&mut *conn).await?;
    let Some((_, code)) = all.roles.iter().find(|(id, _)| *id == from) else {
        return Ok(());
    };
    sqlx::query(
        "UPDATE notify_events SET roles = array_append(roles, $1) WHERE $2 = ANY(roles) AND NOT $1 = ANY(roles)",
    )
    .bind(role)
    .bind(from)
    .execute(&mut *conn)
    .await?;
    for def in contracts::notify::EVENTS {
        let (freq, till) = all.role_rule(def, from, code);
        sqlx::query(
            "INSERT INTO notify_rules (tenant_id, role_id, event, freq, in_app, till, desktop, telegram)
             VALUES (app_tenant(), $1, $2, $3, true, $4, true, false) ON CONFLICT (role_id, event) DO NOTHING",
        )
        .bind(role)
        .bind(def.code)
        .bind(freq.code())
        .bind(till)
        .execute(&mut *conn)
        .await?;
    }
    Ok(())
}
