//! «Настройки › Покупатели» (ТЗ §9.9 `customers.*`; макет SetCustomers): анкета, правила и согласия, срок хранения,
//! приглашение. Действующий текст правил — в настройках, прежние — в журнале действий: по ним видно, с чем именно
//! покупатель согласился.

use std::collections::BTreeMap;

use chrono::Utc;
use contracts::customers::{
    CustomerScale, CustomerSettings, CustomerSettingsInput, CustomerSettingsView, FormField, SignupInvite,
};
use module_core::audit::{self, Action, Confirmed};
use module_core::settings as store;
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::PgConnection;
use uuid::Uuid;

use super::repo;

const KEY: &str = "customers";
/// Сроки хранения на выбор, месяцев (ADR-0066, вопрос 150).
const RETENTION: [i32; 2] = [36, 60];
const RULES_MAX: usize = 20_000;
/// Черновик правил: владелец правит его и сохраняет, до этого регистрация закрыта.
const RULES_DRAFT: &str = include_str!("rules_draft.txt");
/// Пункт правил о сроке хранения: без срока, 36 и 60 месяцев — по строке.
const RULES_KEEP: &str = include_str!("rules_keep.txt");

/// Правила обещают один срок хранения, а настроен другой: текст с верным. Пункт написан своими словами — `None`.
fn rules_fix(s: &CustomerSettings) -> Option<String> {
    let mut lines = RULES_KEEP.lines();
    let texts = [None, Some(36), Some(60)].map(|m| (m, lines.next().unwrap_or_default()));
    let right = texts.iter().find(|(m, _)| *m == s.retention_months)?.1;
    let wrong = texts
        .iter()
        .find(|(m, t)| *m != s.retention_months && s.rules_text.contains(t))?
        .1;
    Some(s.rules_text.replace(wrong, right))
}

const ASK: FormField = FormField {
    ask: true,
    required: true,
};
const SKIP: FormField = FormField {
    ask: false,
    required: false,
};

fn defaults() -> CustomerSettings {
    CustomerSettings {
        last_name: ASK,
        birth_date: ASK,
        city: SKIP,
        email: SKIP,
        preferences: SKIP,
        sizes: BTreeMap::new(),
        marketing: true,
        rules_text: RULES_DRAFT.trim().to_owned(),
        rules_version: None,
        retention_months: None,
        signup_message: i18n::tr("customers-invite-message").to_owned(),
    }
}

pub async fn read(conn: &mut PgConnection) -> AppResult<CustomerSettings> {
    match store::get(conn, KEY).await? {
        Some(v) => serde_json::from_value(v).map_err(|e| AppError::Internal(e.to_string())),
        None => Ok(defaults()),
    }
}

pub async fn scales(conn: &mut PgConnection) -> AppResult<Vec<CustomerScale>> {
    Ok(repo::scales(conn)
        .await?
        .into_iter()
        .map(|s| CustomerScale {
            id: s.id,
            name: s.name,
            values: s.values,
        })
        .collect())
}

pub async fn invite(conn: &mut PgConnection, tenant_id: Uuid) -> AppResult<SignupInvite> {
    let s = read(conn).await?;
    Ok(SignupInvite {
        path: format!("/reg/{}", repo::signup_code(conn, tenant_id).await?),
        open: s.rules_version.is_some(),
        message: s.signup_message.replace("[магазин]", &repo::shop(conn).await?.0),
    })
}

pub async fn invite_view(db: &Db, ctx: &Ctx) -> AppResult<SignupInvite> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let out = invite(&mut tx, ctx.tenant_id).await?;
    tx.commit().await?;
    Ok(out)
}

pub async fn view(db: &Db, ctx: &Ctx) -> AppResult<CustomerSettingsView> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let settings = read(&mut tx).await?;
    let out = CustomerSettingsView {
        rules_fix: rules_fix(&settings),
        settings,
        scales: scales(&mut tx).await?,
        invite: invite(&mut tx, ctx.tenant_id).await?,
    };
    tx.commit().await?;
    Ok(out)
}

fn field(f: FormField) -> FormField {
    FormField {
        ask: f.ask,
        required: f.ask && f.required,
    }
}

/// Сохранить. Новый текст правил — новая версия по дню магазина: «2026-12-24», второй раз за день — «2026-12-24.2».
/// Присланная версия не читается. С `keep_rules` правила остаются как были: анкету меняют, не открывая регистрацию.
/// Присылается только изменённое, остальное — как на сервере (замечание 563).
pub async fn save(db: &Db, ctx: &Ctx, change: serde_json::Value) -> AppResult<CustomerSettingsView> {
    let by = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    store::lock(&mut tx, ctx.tenant_id, KEY).await?;
    let old = read(&mut tx).await?;
    let now = CustomerSettingsInput {
        settings: old.clone(),
        keep_rules: false,
    };
    let body: CustomerSettingsInput = store::patched(&now, change)?;
    let input = &body.settings;
    let refuse = |text: &str| Err(AppError::Validation(text.into()));
    let rules_text = input.rules_text.trim().replace("\r\n", "\n");
    if !body.keep_rules && (rules_text.is_empty() || rules_text.chars().count() > RULES_MAX) {
        return refuse(i18n::tr("customers-rules-length"));
    }
    if input.retention_months.is_some_and(|m| !RETENTION.contains(&m)) {
        return refuse(i18n::tr("customers-retention-values"));
    }
    let signup_message = input.signup_message.trim().to_owned();
    if signup_message.chars().count() > 500 || !signup_message.contains("[ссылка]") {
        return refuse(i18n::tr("customers-message-link"));
    }
    let known = scales(&mut tx).await?;
    let rules_text = if body.keep_rules {
        old.rules_text.clone()
    } else {
        rules_text
    };
    let new_rules = !body.keep_rules && (old.rules_version.is_none() || old.rules_text != rules_text);
    let rules_version = if new_rules {
        let today = Utc::now().with_timezone(&store::tenant_offset(&mut tx).await?);
        Some(next_version(
            old.rules_version.as_deref(),
            &today.format("%Y-%m-%d").to_string(),
        ))
    } else {
        old.rules_version.clone()
    };
    let new = CustomerSettings {
        last_name: field(input.last_name),
        birth_date: field(input.birth_date),
        city: field(input.city),
        email: field(input.email),
        preferences: field(input.preferences),
        sizes: input
            .sizes
            .iter()
            .filter(|(id, f)| f.ask && known.iter().any(|s| s.id == **id))
            .map(|(id, f)| (*id, field(*f)))
            .collect(),
        marketing: input.marketing,
        rules_text,
        rules_version,
        retention_months: input.retention_months,
        signup_message,
    };
    if new != old {
        let value = serde_json::to_value(&new).map_err(|e| AppError::Internal(e.to_string()))?;
        store::put(&mut tx, ctx.tenant_id, KEY, &value, by).await?;
        let mut diff = value;
        if !new_rules && let Some(o) = diff.as_object_mut() {
            o.remove("rules_text");
        }
        // Поля анкеты — «было» и «стало»; тексты правил и приглашения длинные, о них — только что они изменены.
        let plain = |s: &CustomerSettings| -> AppResult<serde_json::Value> {
            let mut v = serde_json::to_value(s).map_err(|e| AppError::Internal(e.to_string()))?;
            if let Some(o) = v.as_object_mut() {
                o.retain(|k, _| !["rules_text", "signup_message", "sizes"].contains(&k.as_str()));
            }
            Ok(v)
        };
        let mut changes = audit::changes(&plain(&old)?, &plain(&new)?)?;
        let edited = [
            ("rules_text", old.rules_text != new.rules_text),
            ("signup_message", old.signup_message != new.signup_message),
            ("signup_sizes", old.sizes != new.sizes),
        ];
        for (field, _) in edited.iter().filter(|(_, changed)| *changed) {
            changes.extend(audit::Change::new(field, None, Some("edited".into())));
        }
        diff["changes"] = serde_json::json!(changes);
        audit::record(
            &mut tx,
            audit::Entry {
                tenant_id: ctx.tenant_id,
                user_id: Some(by),
                device_id: ctx.device_id,
                entity: "customer_settings",
                entity_id: ctx.tenant_id,
                action: Action::Update,
                confirmed_by: Confirmed::None,
                diff: Some(diff),
                comment: None,
            },
        )
        .await?;
    }
    tx.commit().await?;
    view(db, ctx).await
}

fn next_version(old: Option<&str>, today: &str) -> String {
    match old.and_then(|v| v.strip_prefix(today)) {
        None => today.to_owned(),
        Some(rest) => {
            let n: u32 = rest.strip_prefix('.').and_then(|n| n.parse().ok()).unwrap_or(1);
            format!("{today}.{}", n + 1)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::next_version;

    #[test]
    fn versions_by_day() {
        assert_eq!(next_version(None, "2026-12-24"), "2026-12-24");
        assert_eq!(next_version(Some("2026-12-01"), "2026-12-24"), "2026-12-24");
        assert_eq!(next_version(Some("2026-12-24"), "2026-12-24"), "2026-12-24.2");
        assert_eq!(next_version(Some("2026-12-24.2"), "2026-12-24"), "2026-12-24.3");
    }

    /// Замечание 595: срок в правилах и в настройке — один; свой текст владельца не меняется.
    #[test]
    fn rules_name_the_chosen_term() {
        let mut s = super::defaults();
        assert_eq!(super::rules_fix(&s), None);
        s.retention_months = Some(36);
        let fixed = super::rules_fix(&s).unwrap();
        assert!(fixed.contains("3 года после последней покупки") && !fixed.contains("пока вы не попросите"));
        s.rules_text = fixed;
        assert_eq!(super::rules_fix(&s), None);
        s.retention_months = None;
        assert_eq!(super::rules_fix(&s).as_deref(), Some(super::RULES_DRAFT.trim()));
        s.rules_text = "Свои правила".into();
        assert_eq!(super::rules_fix(&s), None);
    }
}
