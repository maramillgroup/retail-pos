//! Разделы бокового меню (ТЗ 8.1) и их видимость по правам (П7: недоступное не показывается).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::Permission;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "snake_case")]
pub enum Section {
    Pos,
    Home,
    Sales,
    Stock,
    Money,
    Analytics,
    Staff,
    Assistant,
    Settings,
}

impl Section {
    /// Порядок меню (ТЗ 8.1): Касса, Главная, Продажи, Склад, Деньги, Аналитика, Персонал, Помощник, Настройки.
    pub const ORDER: [Section; 9] = [
        Section::Pos,
        Section::Home,
        Section::Sales,
        Section::Stock,
        Section::Money,
        Section::Analytics,
        Section::Staff,
        Section::Assistant,
        Section::Settings,
    ];

    pub fn title(self) -> &'static str {
        match self {
            Section::Pos => i18n::tr("section-pos"),
            Section::Home => i18n::tr("section-home"),
            Section::Sales => i18n::tr("section-sales"),
            Section::Stock => i18n::tr("section-stock"),
            Section::Money => i18n::tr("section-money"),
            Section::Analytics => i18n::tr("section-analytics"),
            Section::Staff => i18n::tr("section-staff"),
            Section::Assistant => i18n::tr("section-assistant"),
            Section::Settings => i18n::tr("section-settings"),
        }
    }

    /// Префикс кода права, который открывает раздел.
    fn prefix(self) -> &'static str {
        match self {
            Section::Pos => "pos.",
            Section::Home => "home.",
            Section::Sales => "sales.",
            Section::Stock => "stock.",
            Section::Money => "money.",
            Section::Analytics => "analytics.",
            Section::Staff => "staff.",
            Section::Assistant => "ai.",
            Section::Settings => "settings.",
        }
    }

    pub fn visible_with(self, granted: &[Permission]) -> bool {
        granted.iter().any(|p| p.code().starts_with(self.prefix()))
    }
}

/// Разделы, которые видит пользователь с этим набором прав, в порядке меню.
pub fn visible_sections(granted: &[Permission]) -> Vec<Section> {
    Section::ORDER.into_iter().filter(|s| s.visible_with(granted)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{MATRIX, RoleCode};

    fn defaults(role: RoleCode) -> Vec<Permission> {
        MATRIX
            .iter()
            .filter(|d| d.default_for(role).is_granted())
            .map(|d| d.permission)
            .collect()
    }

    #[test]
    fn owner_sees_every_section() {
        assert_eq!(visible_sections(&defaults(RoleCode::Owner)), Section::ORDER.to_vec());
    }

    #[test]
    fn seller_does_not_see_money_analytics_settings() {
        let s = visible_sections(&defaults(RoleCode::Seller));
        assert_eq!(
            s,
            vec![
                Section::Pos,
                Section::Home,
                Section::Sales,
                Section::Stock,
                Section::Staff,
                Section::Assistant
            ]
        );
        assert_eq!(Section::Money.title(), "Деньги");
    }

    #[test]
    fn manager_sees_settings_but_no_permissions_means_empty_menu() {
        assert!(visible_sections(&defaults(RoleCode::Manager)).contains(&Section::Settings));
        assert!(visible_sections(&[]).is_empty());
    }
}
