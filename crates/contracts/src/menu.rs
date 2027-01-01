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
    Partners,
    Money,
    Analytics,
    Staff,
    Assistant,
    Settings,
}

impl Section {
    /// Порядок меню (ТЗ 8.1): Касса, Главная, Продажи, Склад, Контрагенты, Финансы, Аналитика, Персонал, Помощник, Настройки.
    pub const ORDER: [Section; 10] = [
        Section::Pos,
        Section::Home,
        Section::Sales,
        Section::Stock,
        Section::Partners,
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
            Section::Partners => i18n::tr("section-partners"),
            Section::Money => i18n::tr("section-money"),
            Section::Analytics => i18n::tr("section-analytics"),
            Section::Staff => i18n::tr("section-staff"),
            Section::Assistant => i18n::tr("section-assistant"),
            Section::Settings => i18n::tr("section-settings"),
        }
    }

    /// Права, с которыми в разделе есть что открыть (ADR-0081). Одного права с тем же префиксом мало: «оформить возврат»
    /// без «продавать» — это право подтвердить чужой возврат, экрана кассы у такого сотрудника нет.
    fn opened_by(self) -> &'static [Permission] {
        use Permission::*;
        match self {
            Section::Pos => &[PosSell],
            Section::Home => &[HomeView],
            Section::Sales => &[SalesReceiptsView, SalesPromosManage, SalesOrdersManage],
            Section::Stock => &[StockProductsView, StockInventoryCount],
            // Поставщиков видят и те, кто принимает товар, — как в «Складе» до ADR-0143.
            Section::Partners => &[
                SalesCustomersView,
                StockSuppliersManage,
                StockReceiptDraft,
                StockReceiptPost,
            ],
            Section::Money => &[MoneyCashView, MoneyExpensesManage, MoneyProfitView],
            Section::Analytics => &[AnalyticsView],
            Section::Staff => &[StaffView, StaffTimesheetView],
            Section::Assistant => &[AiChat, AiKbEdit, AiTicketsAll],
            Section::Settings => &[
                SettingsCompany,
                SettingsRoles,
                SettingsSecurity,
                SettingsNotify,
                SettingsDevices,
                SettingsAssistant,
            ],
        }
    }

    /// С этим правом в меню появляется раздел (замечание 573).
    pub fn any_opened_by(p: Permission) -> bool {
        Section::ORDER.iter().any(|s| s.opened_by().contains(&p))
    }

    pub fn visible_with(self, granted: &[Permission]) -> bool {
        self.opened_by().iter().any(|p| granted.contains(p))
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
                Section::Partners,
                Section::Staff,
                Section::Assistant
            ]
        );
        assert_eq!(Section::Money.title(), "Финансы");
    }

    #[test]
    fn section_without_a_screen_is_hidden() {
        // Подтверждает чужой возврат, но сам не продаёт: «Кассы» в меню нет.
        assert!(visible_sections(&[Permission::PosReturn, Permission::PosCashInOut]).is_empty());
        assert!(visible_sections(&[Permission::MoneyMonthClose, Permission::SettingsModules]).is_empty());
        assert_eq!(visible_sections(&[Permission::SettingsNotify]), vec![Section::Settings]);
        assert_eq!(
            visible_sections(&[Permission::StockInventoryCount]),
            vec![Section::Stock]
        );
        // Покупатели — раздел «Контрагенты», «Продажи» ради них не открываются (ADR-0143).
        assert_eq!(
            visible_sections(&[Permission::SalesCustomersView]),
            vec![Section::Partners]
        );
    }

    #[test]
    fn manager_sees_settings_but_no_permissions_means_empty_menu() {
        assert!(visible_sections(&defaults(RoleCode::Manager)).contains(&Section::Settings));
        assert!(visible_sections(&[]).is_empty());
    }
}
