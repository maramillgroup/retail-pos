pub mod drafts;
pub mod import;
pub mod lookup;
pub mod places;
pub mod posting;
pub mod product_card;
pub mod products;
pub mod suppliers;

use chrono::NaiveDate;
use contracts::Permission;
use module_core::audit::{self, Action, Confirmed};
use platform::{AppError, AppResult, Ctx};
use uuid::Uuid;

/// Вид складского документа этапа В1. Инвентаризация — веха В4.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DocType {
    Receipt,
    Writeoff,
    Revalue,
}

impl DocType {
    pub fn code(self) -> &'static str {
        match self {
            DocType::Receipt => "receipt",
            DocType::Writeoff => "writeoff",
            DocType::Revalue => "revalue",
        }
    }

    pub fn from_code(code: &str) -> Option<DocType> {
        [DocType::Receipt, DocType::Writeoff, DocType::Revalue]
            .into_iter()
            .find(|t| t.code() == code)
    }

    pub fn draft_permission(self) -> Permission {
        match self {
            DocType::Receipt => Permission::StockReceiptDraft,
            DocType::Writeoff => Permission::StockWriteoffDraft,
            DocType::Revalue => Permission::StockRevalueDraft,
        }
    }

    pub fn post_permission(self) -> Permission {
        match self {
            DocType::Receipt => Permission::StockReceiptPost,
            DocType::Writeoff => Permission::StockWriteoffPost,
            DocType::Revalue => Permission::StockRevaluePost,
        }
    }

    /// «Приход № 13» (ТЗ 7.7).
    pub fn title(self, number: i32) -> String {
        let name = match self {
            DocType::Receipt => "Приход",
            DocType::Writeoff => "Списание",
            DocType::Revalue => "Переоценка",
        };
        format!("{name} № {number}")
    }
}

/// Пустая строка после обрезки пробелов — «не задано».
pub(crate) fn opt(s: Option<&str>) -> Option<String> {
    s.map(str::trim).filter(|v| !v.is_empty()).map(str::to_owned)
}

pub(crate) fn max_len(value: &Option<String>, max: usize, what: &str) -> AppResult<()> {
    if value.as_deref().is_some_and(|v| v.chars().count() > max) {
        return Err(AppError::Validation(format!("{what} — до {max} символов")));
    }
    Ok(())
}

/// Дата `ГГГГ-ММ-ДД`.
pub(crate) fn parse_date(value: &str, what: &str) -> AppResult<NaiveDate> {
    NaiveDate::parse_from_str(value.trim(), "%Y-%m-%d")
        .map_err(|_| AppError::Validation(format!("{what}: дата в формате дд.мм.гггг")))
}

pub(crate) async fn record(
    conn: &mut sqlx::PgConnection,
    ctx: &Ctx,
    id: Uuid,
    action: Action,
    confirmed_by: Confirmed,
    diff: serde_json::Value,
    comment: Option<&str>,
) -> AppResult<()> {
    audit::record(
        conn,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: ctx.user_id,
            device_id: ctx.device_id,
            entity: "documents",
            entity_id: id,
            action,
            confirmed_by,
            diff: Some(diff),
            comment,
        },
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn doc_types_round_trip_and_titles() {
        for t in [DocType::Receipt, DocType::Writeoff, DocType::Revalue] {
            assert_eq!(DocType::from_code(t.code()), Some(t));
        }
        assert_eq!(DocType::from_code("inventory"), None);
        assert_eq!(DocType::Receipt.title(13), "Приход № 13");
        assert_eq!(DocType::Writeoff.post_permission(), Permission::StockWriteoffPost);
        assert_eq!(DocType::Revalue.draft_permission(), Permission::StockRevalueDraft);
    }

    #[test]
    fn dates_and_text_limits() {
        assert_eq!(
            parse_date(" 2026-12-02 ", "Дата").ok(),
            NaiveDate::from_ymd_opt(2026, 12, 2)
        );
        assert!(parse_date("02.12.2026", "Дата").is_err());
        assert_eq!(opt(Some("  ")), None);
        assert!(max_len(&Some("абв".into()), 2, "Комментарий").is_err());
        assert!(max_len(&Some("абв".into()), 3, "Комментарий").is_ok());
    }
}
