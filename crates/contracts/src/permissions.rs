//! Коды прав и матрица прав по умолчанию (ТЗ 5.1, 5.2).
//! Код права — `раздел.объект.действие`; префикс — раздел меню, а не код модуля.

use serde::{Deserialize, Serialize};

/// Встроенные роли (ТЗ 5.1). Свои роли создаются копированием встроенной.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RoleCode {
    Owner,
    Manager,
    Seller,
    Custom,
}

impl RoleCode {
    pub fn as_str(self) -> &'static str {
        match self {
            RoleCode::Owner => "owner",
            RoleCode::Manager => "manager",
            RoleCode::Seller => "seller",
            RoleCode::Custom => "custom",
        }
    }
}

/// Значение ячейки матрицы 5.2: «—», «✓», «✓ PIN», «свои».
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Grant {
    Deny,
    Allow,
    AllowPin,
    Own,
}

impl Grant {
    pub fn is_granted(self) -> bool {
        !matches!(self, Grant::Deny)
    }
    pub fn require_pin(self) -> bool {
        matches!(self, Grant::AllowPin)
    }
    /// Область данных `own` / `all` (ТЗ 5.1).
    pub fn scope(self) -> &'static str {
        if matches!(self, Grant::Own) { "own" } else { "all" }
    }
}

/// Строка матрицы 5.2.
#[derive(Clone, Copy, Debug)]
pub struct PermissionDef {
    pub permission: Permission,
    pub section: &'static str,
    pub title: &'static str,
    pub owner: Grant,
    pub manager: Grant,
    pub seller: Grant,
}

impl PermissionDef {
    /// У права есть область «свои / все» (ТЗ 5.1): хотя бы у одной роли по матрице — «свои».
    pub fn scoped(&self) -> bool {
        [self.owner, self.manager, self.seller]
            .iter()
            .any(|g| matches!(g, Grant::Own))
    }

    pub fn default_for(&self, role: RoleCode) -> Grant {
        match role {
            RoleCode::Owner => self.owner,
            RoleCode::Manager => self.manager,
            RoleCode::Seller => self.seller,
            RoleCode::Custom => Grant::Deny,
        }
    }
}

macro_rules! permissions {
    ($( $variant:ident = $code:literal, $section:literal, $title:literal, $o:ident, $m:ident, $s:ident; )*) => {
        /// Код права (ТЗ 5.2). Новый код добавляется только сюда, вместе со строкой матрицы.
        #[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
        pub enum Permission { $( $variant, )* }

        impl Permission {
            pub fn code(self) -> &'static str {
                match self { $( Permission::$variant => $code, )* }
            }
            pub fn from_code(code: &str) -> Option<Permission> {
                match code { $( $code => Some(Permission::$variant), )* _ => None }
            }
        }

        /// Матрица прав по умолчанию (ТЗ 5.2), в порядке разделов меню.
        pub const MATRIX: &[PermissionDef] = &[
            $( PermissionDef {
                permission: Permission::$variant,
                section: $section,
                title: $title,
                owner: Grant::$o,
                manager: Grant::$m,
                seller: Grant::$s,
            }, )*
        ];
    };
}

permissions! {
    HomeView = "home.view", "Главная", "открыть Главную", Allow, Allow, Allow;
    HomeProfit = "home.profit", "Главная", "видеть прибыль и маржу", Allow, Deny, Deny;
    PosSell = "pos.sell", "Касса", "продавать", Allow, Allow, Allow;
    PosShiftOpenClose = "pos.shift.open_close", "Касса", "открыть и закрыть смену, Z-отчёт", Allow, Allow, Allow;
    PosReturn = "pos.return", "Касса", "оформить возврат", AllowPin, AllowPin, AllowPin;
    PosCashInOut = "pos.cash_in_out", "Касса", "внесение и изъятие", AllowPin, AllowPin, Deny;
    PosDiscountManual = "pos.discount.manual", "Касса", "ручная скидка", AllowPin, AllowPin, Deny;
    PosSellNoStock = "pos.sell.no_stock", "Касса", "продажа без остатка", AllowPin, AllowPin, Deny;
    PosDiscountBirthday = "pos.discount.birthday", "Касса", "скидка ко дню рождения", Allow, Allow, Allow;
    PosCustomerFind = "pos.customer.find", "Касса", "найти покупателя по телефону и привязать к чеку", Allow, Allow, Allow;
    SalesReceiptsView = "sales.receipts.view", "Продажи", "список и карточка чеков", Allow, Allow, Own;
    SalesPromosManage = "sales.promos.manage", "Продажи", "создавать и менять акции", Allow, Allow, Deny;
    SalesCustomersView = "sales.customers.view", "Продажи", "список и карточка покупателей", Allow, Allow, Deny;
    SalesCustomersDelete = "sales.customers.delete", "Продажи", "удалить данные по просьбе покупателя", AllowPin, Deny, Deny;
    SalesCustomersEditBirthdate = "sales.customers.edit_birthdate", "Продажи", "изменить дату рождения", AllowPin, Deny, Deny;
    SalesOrdersManage = "sales.orders.manage", "Продажи", "заказы онлайн: создать, собрать, выдать", Allow, Allow, Allow;
    StockProductsView = "stock.products.view", "Склад", "товары и остатки", Allow, Allow, Allow;
    StockProductsViewCost = "stock.products.view_cost", "Склад", "видеть закупочную цену и себестоимость", Allow, Allow, Deny;
    StockProductsEdit = "stock.products.edit", "Склад", "изменить карточку товара", Allow, Allow, Deny;
    StockReceiptDraft = "stock.receipt.draft", "Склад", "создать и править черновик прихода", Allow, Allow, Own;
    StockReceiptPost = "stock.receipt.post", "Склад", "провести приход", AllowPin, AllowPin, Deny;
    StockWriteoffDraft = "stock.writeoff.draft", "Склад", "черновик списания", Allow, Allow, Own;
    StockWriteoffPost = "stock.writeoff.post", "Склад", "провести списание", AllowPin, AllowPin, Deny;
    StockInventoryCount = "stock.inventory.count", "Склад", "считать по местам", Allow, Allow, Allow;
    StockInventoryPost = "stock.inventory.post", "Склад", "начать и провести инвентаризацию", AllowPin, AllowPin, Deny;
    StockRevalueDraft = "stock.revalue.draft", "Склад", "создать и править черновик переоценки", Allow, Allow, Deny;
    StockRevaluePost = "stock.revalue.post", "Склад", "провести переоценку", AllowPin, AllowPin, Deny;
    StockUnpost = "stock.unpost", "Склад", "отменить проведение любого документа", AllowPin, Deny, Deny;
    StockPlacesManage = "stock.places.manage", "Склад", "места хранения", Allow, Allow, Deny;
    StockSuppliersManage = "stock.suppliers.manage", "Склад", "поставщики", Allow, Allow, Deny;
    StockLabelsPrint = "stock.labels.print", "Склад", "печать этикеток", Allow, Allow, Allow;
    MoneyCashView = "money.cash.view", "Деньги", "касса, смены", Allow, Allow, Deny;
    MoneyExpensesManage = "money.expenses.manage", "Деньги", "расходы", Allow, Allow, Deny;
    MoneyProfitView = "money.profit.view", "Деньги", "прибыль и убытки", Allow, Deny, Deny;
    MoneyMonthClose = "money.month.close", "Деньги", "закрыть месяц", AllowPin, Deny, Deny;
    AnalyticsView = "analytics.view", "Аналитика", "отчёты", Allow, Allow, Deny;
    AnalyticsViewCost = "analytics.view_cost", "Аналитика", "отчёты с себестоимостью и маржой", Allow, Deny, Deny;
    StaffView = "staff.view", "Персонал", "список сотрудников", Allow, Allow, Deny;
    StaffEdit = "staff.edit", "Персонал", "добавлять и изменять сотрудников, схемы оплаты", Allow, Deny, Deny;
    StaffBadges = "staff.badges", "Персонал", "печатать бейджи, сбрасывать PIN", AllowPin, AllowPin, Deny;
    StaffAccessClose = "staff.access.close", "Персонал", "закрывать доступ сотруднику", AllowPin, Deny, Deny;
    StaffTimesheetView = "staff.timesheet.view", "Персонал", "табель и начисления", Allow, Allow, Own;
    StaffPayrollPay = "staff.payroll.pay", "Персонал", "выплатить, закрыть месяц", AllowPin, Deny, Deny;
    AiChat = "ai.chat", "Помощник", "пользоваться чатом, поручать черновики", Allow, Allow, Allow;
    AiDialogsAll = "ai.dialogs.all", "Помощник", "видеть диалоги сотрудников", Allow, Deny, Deny;
    AiKbEdit = "ai.kb.edit", "Помощник", "добавлять и менять статьи базы знаний", Allow, Allow, Deny;
    AiTicketsAll = "ai.tickets.all", "Помощник", "видеть обращения сотрудников", Allow, Allow, Own;
    SettingsCompany = "settings.company", "Настройки", "Компания, Печать, Клиенты, Связь и копии", Allow, Allow, Deny;
    SettingsRoles = "settings.roles", "Настройки", "Роли и права", Allow, Deny, Deny;
    SettingsSecurity = "settings.security", "Настройки", "PIN и защита", Allow, Deny, Deny;
    SettingsNotify = "settings.notify", "Настройки", "Настройки уведомлений", Allow, Deny, Deny;
    SettingsAssistant = "settings.assistant", "Настройки", "Помощник: лимиты", Allow, Deny, Deny;
    SettingsBackupRestore = "settings.backup.restore", "Настройки", "скачать копию, восстановить", AllowPin, Deny, Deny;
    SettingsModules = "settings.modules", "Настройки", "включить и выключить модули магазина", AllowPin, Deny, Deny;
    SelfPinChange = "self.pin.change", "Личное", "сменить свой PIN", Allow, Allow, Allow;
    SelfLook = "self.look", "Личное", "Внешний вид (личные настройки)", Allow, Allow, Allow;
}

impl Permission {
    pub fn all() -> impl Iterator<Item = Permission> {
        MATRIX.iter().map(|d| d.permission)
    }

    pub fn def(self) -> &'static PermissionDef {
        // Каждый вариант перечисления порождён строкой MATRIX, поэтому строка всегда есть.
        MATRIX.iter().find(|d| d.permission == self).unwrap_or(&MATRIX[0])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn matrix_matches_tz_5_2_size_and_codes_are_unique() {
        // 54 права ТЗ §5.2, «Продажа без остатка» (ADR-0038 п. 8), «Настройки уведомлений» (ADR-0046 п. 9).
        assert_eq!(MATRIX.len(), 56);
        let codes: HashSet<_> = MATRIX.iter().map(|d| d.permission.code()).collect();
        assert_eq!(codes.len(), MATRIX.len());
    }

    #[test]
    fn codes_round_trip() {
        for p in Permission::all() {
            assert_eq!(Permission::from_code(p.code()), Some(p));
            assert_eq!(p.def().permission, p);
        }
        assert_eq!(Permission::from_code("nope"), None);
    }

    #[test]
    fn owner_has_every_permission() {
        assert!(MATRIX.iter().all(|d| d.owner.is_granted()));
    }

    #[test]
    fn seller_defaults_follow_the_matrix() {
        let p = Permission::StockReceiptPost.def();
        assert_eq!(p.default_for(RoleCode::Seller), Grant::Deny);
        assert_eq!(p.default_for(RoleCode::Manager), Grant::AllowPin);
        let r = Permission::SalesReceiptsView.def();
        assert_eq!(r.default_for(RoleCode::Seller).scope(), "own");
        assert!(Permission::PosReturn.def().seller.require_pin());
        assert_eq!(Permission::HomeView.def().default_for(RoleCode::Custom), Grant::Deny);
    }

    #[test]
    fn role_codes() {
        assert_eq!(RoleCode::Owner.as_str(), "owner");
        assert_eq!(RoleCode::Custom.as_str(), "custom");
    }
}
