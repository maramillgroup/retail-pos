//! Поддержка (замечания 31, 74 к b1.2): журнал приложения ПК, отправленный кнопкой «Отправить журнал в поддержку»,
//! и номер WhatsApp поддержки из настроек сервера (`RETAIL_SUPPORT_WHATSAPP`; в репозитории номера нет, ADR-0024).

use contracts::api::{SupportInfo, SupportLogInput};
use platform::{AppError, AppResult, Ctx, Db};
use uuid::Uuid;

/// Журнал — не больше 512 КБ; хранится 30 дней.
pub const MAX_LOG: usize = 512 * 1024;
const KEEP_DAYS: i32 = 30;

/// Номер WhatsApp поддержки; не задан — пункта «Написать в поддержку» нет.
pub fn info() -> SupportInfo {
    SupportInfo {
        whatsapp: std::env::var("RETAIL_SUPPORT_WHATSAPP")
            .ok()
            .map(|v| v.chars().filter(char::is_ascii_digit).collect::<String>())
            .filter(|v| (7..=15).contains(&v.len())),
    }
}

/// Принять журнал: ещё раз убрать то, что похоже на ПДн и секреты (ADR-0002), и удалить журналы старше 30 дней.
pub async fn save_log(db: &Db, ctx: &Ctx, input: &SupportLogInput) -> AppResult<Uuid> {
    if input.body.len() > MAX_LOG {
        return Err(AppError::Validation(i18n::tr("journal-too-big").into()));
    }
    let short = |v: &str| v.chars().take(40).collect::<String>();
    let id = Uuid::now_v7();
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    sqlx::query!(
        "DELETE FROM support_logs WHERE created_at < now() - make_interval(days => $1)",
        KEEP_DAYS
    )
    .execute(&mut *tx)
    .await?;
    sqlx::query!(
        r#"INSERT INTO support_logs (id, tenant_id, device_id, user_id, app_version, platform, body)
           VALUES ($1, $2, $3, $4, $5, $6, $7)"#,
        id,
        ctx.tenant_id,
        ctx.device_id,
        ctx.user_id,
        short(&input.app_version),
        short(&input.platform),
        format!("{}{}", mask(&input.body), deleted_drafts(&mut tx).await?)
    )
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(id)
}

/// Удалённые черновики документов за 30 дней со всех компьютеров магазина — к журналу поддержки: номер за удалённым
/// черновиком не переиспользуется, пропуск объясняется этой записью (ADR-0037 п. 2). Без имён: роль и код сотрудника.
async fn deleted_drafts(conn: &mut sqlx::PgConnection) -> AppResult<String> {
    let rows = sqlx::query!(
        r#"SELECT at, user_id, diff->>'doc_type' AS doc_type, (diff->>'number')::int AS number, diff->>'role' AS role
           FROM audit_log
           WHERE entity = 'documents' AND action = 'delete' AND at > now() - make_interval(days => $1)
           ORDER BY at"#,
        KEEP_DAYS
    )
    .fetch_all(conn)
    .await?;
    let mut out = String::from("\n--- Удалённые черновики за 30 дней (журнал действий сервера) ---\n");
    if rows.is_empty() {
        out.push_str("нет\n");
    }
    for r in rows {
        let kind = match r.doc_type.as_deref() {
            Some("receipt") => "Приёмка",
            Some("writeoff") => "Списание",
            Some("inventory") => "Инвентаризация",
            Some("revalue") => "Переоценка",
            _ => "Документ",
        };
        let number = r.number.map_or_else(
            || "без номера".to_owned(),
            |n| format!("№ {}", contracts::numbering::text(n)),
        );
        let code: String = r
            .user_id
            .map(|u| u.simple().to_string())
            .unwrap_or_default()
            .chars()
            .rev()
            .take(6)
            .collect::<String>()
            .chars()
            .rev()
            .collect();
        out.push_str(&format!(
            "{} UTC · {kind} {number}, черновик удалён · {}, сотрудник {}\n",
            r.at.format("%d.%m.%Y %H:%M"),
            r.role.as_deref().unwrap_or("роль не записана"),
            if code.is_empty() { "—" } else { &code }
        ));
    }
    Ok(out)
}

/// Скрыть похожее на ПДн и секреты: телефоны и длинные числа (7+ цифр), e-mail, длинные токены (24+ знаков). Коды
/// ошибок Windows («0xC0000005») остаются: без них причину не разобрать (ADR-0074).
pub fn mask(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for line in text.split_inclusive('\n') {
        let mut chars = line.char_indices().peekable();
        while let Some((i, c)) = chars.next() {
            if let Some(code) = windows_code(&line[i..]) {
                out.push_str(code);
                for _ in 1..code.len() {
                    chars.next();
                }
                continue;
            }
            if c.is_ascii_digit() || (c == '+' && chars.peek().is_some_and(|(_, n)| n.is_ascii_digit())) {
                // Число с пробелами, скобками и дефисами: «+7 (701) 123-45-67».
                let mut end = i + c.len_utf8();
                let mut digits = usize::from(c.is_ascii_digit());
                while let Some(&(j, n)) = chars.peek() {
                    if n.is_ascii_digit() || matches!(n, ' ' | '-' | '(' | ')') {
                        digits += usize::from(n.is_ascii_digit());
                        end = j + n.len_utf8();
                        chars.next();
                    } else {
                        break;
                    }
                }
                let run = &line[i..end];
                if digits >= 7 {
                    out.push_str("[число]");
                    if run.ends_with(' ') {
                        out.push(' ');
                    }
                } else {
                    out.push_str(run);
                }
                continue;
            }
            out.push(c);
        }
    }
    out.split_inclusive(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | ',' | ';' | '=' | '<' | '>'))
        .map(|w| {
            let core = w
                .trim_end_matches(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | ',' | ';' | '=' | '<' | '>'));
            let tail = &w[core.len()..];
            let token = core.chars().count() >= 24
                && core
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '/' | '+'));
            if core.contains('@') && core.contains('.') {
                format!("[e-mail]{tail}")
            } else if token && !core.contains("://") {
                format!("[токен]{tail}")
            } else {
                w.to_owned()
            }
        })
        .collect()
}

/// Код ошибки Windows в начале строки: «0x» и до 8 шестнадцатеричных знаков.
fn windows_code(text: &str) -> Option<&str> {
    let hex = text.strip_prefix("0x")?;
    let len = hex.bytes().take_while(u8::is_ascii_hexdigit).count();
    (1..=8).contains(&len).then(|| &text[..len + 2])
}

#[cfg(test)]
mod tests {
    use super::mask;

    #[test]
    fn windows_error_code_is_kept() {
        assert_eq!(mask("exception 0xC0000005, код 1"), "exception 0xC0000005, код 1");
        assert!(!mask("0x77012345678").contains("77012345678"));
    }

    #[test]
    fn personal_data_and_secrets_are_hidden() {
        let m = mask(
            "звонок +7 (701) 123-45-67, БИН 123456789012\nвход owner@demo.test token=eyJhbGciOiJIUzI1NiIsInR5cCI6\nприход № 12 на 3 пары, ошибка 409",
        );
        assert!(!m.contains("701"), "{m}");
        assert!(!m.contains("123456789012"), "{m}");
        assert!(!m.contains("owner@demo.test"), "{m}");
        assert!(!m.contains("eyJhbGci"), "{m}");
        assert!(m.contains("приход № 12 на 3 пары, ошибка 409"), "{m}");
        assert!(
            m.contains("[e-mail]") && m.contains("[токен]") && m.contains("[число]"),
            "{m}"
        );
    }
}
