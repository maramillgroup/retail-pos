//! Коды прав и матрица прав по умолчанию (ТЗ 5.1, 5.2).
//! Код права — `раздел.объект.действие`; префикс — раздел меню, а не код модуля. Права «Контрагентов» сохранили прежние
//! коды `sales.customers.*` и `stock.suppliers.manage` (ADR-0143): их хранят роли магазинов.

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
    pub owner: Grant,
    pub manager: Grant,
    pub seller: Grant,
}

impl PermissionDef {
    /// Раздел меню на языке сотрудника — по префиксу кода.
    pub fn section(&self) -> &'static str {
        if self.permission.of_partners() {
            return i18n::tr("section-partners");
        }
        match self.permission.code().split('.').next().unwrap_or("") {
            "ai" => i18n::tr("section-assistant"),
            "self" => i18n::tr("section-personal"),
            prefix => i18n::tr(&format!("section-{prefix}")),
        }
    }

    /// Название права на языке сотрудника.
    pub fn title(&self) -> &'static str {
        i18n::tr(&format!("perm-{}", self.permission.code().replace(['.', '_'], "-")))
    }

    /// У права есть область «свои / все» (ТЗ 5.1): хотя бы у одной роли по матрице — «свои» либо это право на
    /// документы склада (ADR-0137).
    pub fn scoped(&self) -> bool {
        self.permission.by_author()
            || [self.owner, self.manager, self.seller]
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
    ($( $variant:ident = $code:literal, $o:ident, $m:ident, $s:ident; )*) => {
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
                owner: Grant::$o,
                manager: Grant::$m,
                seller: Grant::$s,
            }, )*
        ];
    };
}

permissions! {
    HomeView = "home.view", Allow, Allow, Allow;
    HomeProfit = "home.profit", Allow, Deny, Deny;
    PosSell = "pos.sell", Allow, Allow, Allow;
    PosShiftOpenClose = "pos.shift.open_close", Allow, Allow, Allow;
    PosShiftStaffEnd = "pos.shift.staff_end", AllowPin, AllowPin, Deny;
    PosReturn = "pos.return", AllowPin, AllowPin, AllowPin;
    // Внесение и «Исправить остаток»; изъятие и расход из кассы — отдельным правом (ADR-0119).
    PosCashInOut = "pos.cash_in_out", AllowPin, AllowPin, Deny;
    PosCashOut = "pos.cash_out", AllowPin, AllowPin, Deny;
    PosDiscountManual = "pos.discount.manual", AllowPin, AllowPin, Deny;
    PosSellNoStock = "pos.sell.no_stock", AllowPin, AllowPin, Deny;
    PosLineRemove = "pos.line.remove", Allow, Allow, Allow;
    PosDiscountBirthday = "pos.discount.birthday", Allow, Allow, Allow;
    PosCustomerFind = "pos.customer.find", Allow, Allow, Allow;
    SalesReceiptsView = "sales.receipts.view", Allow, Allow, Own;
    SalesPromosManage = "sales.promos.manage", AllowPin, AllowPin, Deny;
    SalesOrdersManage = "sales.orders.manage", Allow, Allow, Allow;
    StockProductsView = "stock.products.view", Allow, Allow, Allow;
    StockProductsViewCost = "stock.products.view_cost", Allow, Allow, Deny;
    StockProductsEdit = "stock.products.edit", Allow, Allow, Deny;
    StockReceiptDraft = "stock.receipt.draft", Allow, Allow, Own;
    StockReceiptPost = "stock.receipt.post", Allow, Allow, Deny;
    StockWriteoffDraft = "stock.writeoff.draft", Allow, Allow, Own;
    StockWriteoffPost = "stock.writeoff.post", AllowPin, AllowPin, Deny;
    StockInventoryCount = "stock.inventory.count", Allow, Allow, Allow;
    StockInventoryPost = "stock.inventory.post", AllowPin, AllowPin, Deny;
    StockRevalueDraft = "stock.revalue.draft", Allow, Allow, Deny;
    StockRevaluePost = "stock.revalue.post", AllowPin, AllowPin, Deny;
    StockUnpost = "stock.unpost", AllowPin, Deny, Deny;
    StockPlacesManage = "stock.places.manage", Allow, Allow, Deny;
    StockLabelsPrint = "stock.labels.print", Allow, Allow, Allow;
    // «Контрагенты»: покупатели и поставщики (ADR-0143).
    SalesCustomersView = "sales.customers.view", Allow, Allow, Deny;
    SalesCustomersEdit = "sales.customers.edit", Allow, Allow, Deny;
    SalesCustomersDelete = "sales.customers.delete", AllowPin, Deny, Deny;
    SalesCustomersEditBirthdate = "sales.customers.edit_birthdate", AllowPin, Deny, Deny;
    StockSuppliersManage = "stock.suppliers.manage", Allow, Allow, Deny;
    MoneyCashView = "money.cash.view", Allow, Allow, Deny;
    MoneyExpensesManage = "money.expenses.manage", Allow, Allow, Deny;
    MoneyProfitView = "money.profit.view", Allow, Deny, Deny;
    MoneyMonthClose = "money.month.close", AllowPin, Deny, Deny;
    AnalyticsView = "analytics.view", Allow, Allow, Deny;
    AnalyticsViewCost = "analytics.view_cost", Allow, Deny, Deny;
    StaffView = "staff.view", Allow, Allow, Deny;
    StaffEdit = "staff.edit", Allow, Deny, Deny;
    StaffBadges = "staff.badges", AllowPin, AllowPin, Deny;
    StaffAccessClose = "staff.access.close", AllowPin, Deny, Deny;
    StaffPersonalView = "staff.personal.view", Allow, Deny, Deny;
    StaffTimesheetView = "staff.timesheet.view", Allow, Allow, Own;
    StaffPayrollPay = "staff.payroll.pay", AllowPin, Deny, Deny;
    // «История» разделов (ADR-0135): без права — только свои действия.
    StaffHistoryAll = "staff.history.all", Allow, Allow, Deny;
    AiChat = "ai.chat", Allow, Allow, Allow;
    AiDialogsAll = "ai.dialogs.all", Allow, Deny, Deny;
    AiKbEdit = "ai.kb.edit", Allow, Allow, Deny;
    AiTicketsAll = "ai.tickets.all", Allow, Allow, Own;
    SettingsCompany = "settings.company", Allow, Allow, Deny;
    SettingsRoles = "settings.roles", AllowPin, Deny, Deny;
    SettingsSecurity = "settings.security", Allow, Deny, Deny;
    SettingsNotify = "settings.notify", Allow, Deny, Deny;
    // Личные и общие устройства магазина (ADR-0107).
    SettingsDevices = "settings.devices", AllowPin, Deny, Deny;
    SettingsAssistant = "settings.assistant", Allow, Deny, Deny;
    SettingsBackupRestore = "settings.backup.restore", AllowPin, Deny, Deny;
    SettingsModules = "settings.modules", AllowPin, Deny, Deny;
    SelfPinChange = "self.pin.change", Allow, Allow, Allow;
    SelfLook = "self.look", Allow, Allow, Allow;
}

impl Permission {
    /// Право раздела «Контрагенты» (ADR-0143).
    fn of_partners(self) -> bool {
        use Permission::*;
        matches!(
            self,
            SalesCustomersView
                | SalesCustomersEdit
                | SalesCustomersDelete
                | SalesCustomersEditBirthdate
                | StockSuppliersManage
        )
    }

    /// Право задаётся в карточке сотрудника, а не у роли (ADR-0055): в «Ролях и правах» его нет.
    pub fn by_employee(self) -> bool {
        matches!(self, Permission::PosDiscountManual)
    }

    /// Право на документы склада: роли его дают на все документы или только на свои — те, которые сотрудник начал сам
    /// (ADR-0137). По умолчанию — на все.
    pub fn by_author(self) -> bool {
        use Permission::*;
        matches!(
            self,
            StockReceiptPost
                | StockWriteoffPost
                | StockRevalueDraft
                | StockRevaluePost
                | StockInventoryPost
                | StockUnpost
        )
    }

    /// Право действует только у владельца (ADR-0050 п. 6): в других ролях его не показывают и не сохраняют.
    pub fn owner_only(self) -> bool {
        matches!(self, Permission::StaffAccessClose)
    }

    /// Действие подтверждают PIN-кодом, и магазин решает это сам — у каждой роли (ADR-0119). Чего здесь нет, проходит
    /// без кода либо, как вход, подключение устройства и окончание работы, с кодом всегда.
    pub fn confirmable(self) -> bool {
        use Permission::*;
        matches!(
            self,
            PosReturn
                | PosDiscountManual
                | PosCashInOut
                | PosCashOut
                | PosSellNoStock
                | PosLineRemove
                | PosShiftOpenClose
                | SalesPromosManage
                | SalesCustomersDelete
                | SalesCustomersEditBirthdate
                | StockReceiptPost
                | StockWriteoffPost
                | StockInventoryPost
                | StockRevaluePost
                | StockUnpost
                | MoneyMonthClose
                | StaffBadges
                | StaffAccessClose
                | StaffPayrollPay
                | SettingsRoles
                | SettingsDevices
                | SettingsBackupRestore
        )
    }

    /// Действие в кассе, на которое сотрудник без права просит разрешение (ADR-0119): у роли и в карточке сотрудника три
    /// значения — «Разрешено», «С разрешением», «Запрещено».
    pub fn askable(self) -> bool {
        use Permission::*;
        matches!(
            self,
            PosReturn | PosDiscountManual | PosCashInOut | PosCashOut | PosSellNoStock | PosLineRemove
        )
    }

    /// Право, без которого это не действует: нет экрана, где им пользуются (ADR-0081). Область нужного права — «все».
    /// Права кассы, которыми только подтверждают действие другого сотрудника (возврат, внесение, продажа без остатка,
    /// смена), отдельного права не требуют.
    pub fn requires(self) -> Option<Permission> {
        use Permission::*;
        match self {
            HomeProfit => Some(HomeView),
            PosDiscountBirthday => Some(PosSell),
            SalesCustomersEdit | SalesCustomersDelete | SalesCustomersEditBirthdate => Some(SalesCustomersView),
            StockProductsViewCost
            | StockProductsEdit
            | StockReceiptDraft
            | StockReceiptPost
            | StockWriteoffDraft
            | StockWriteoffPost
            | StockRevalueDraft
            | StockRevaluePost
            | StockUnpost
            | StockPlacesManage
            | StockSuppliersManage
            | StockLabelsPrint => Some(StockProductsView),
            StockInventoryPost => Some(StockInventoryCount),
            MoneyMonthClose => Some(MoneyProfitView),
            AnalyticsViewCost => Some(AnalyticsView),
            StaffEdit | StaffBadges | StaffAccessClose | StaffPersonalView => Some(StaffView),
            StaffPayrollPay => Some(StaffTimesheetView),
            AiDialogsAll => Some(AiChat),
            SettingsBackupRestore => Some(SettingsCompany),
            _ => None,
        }
    }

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
        // 54 права ТЗ §5.2, «Продажа без остатка» (ADR-0038 п. 8), «Настройки уведомлений» (ADR-0046 п. 9),
        // «Личные данные сотрудников» (ADR-0050), «Изменить покупателя» (ADR-0066), «Снять со смены другого сотрудника»
        // (ADR-0098), «Устройства» (ADR-0107), «Изъятие наличных» и «Удаление товара из чека» (ADR-0119),
        // «История действий всех сотрудников» (ADR-0135).
        assert_eq!(MATRIX.len(), 63);
        let codes: HashSet<_> = MATRIX.iter().map(|d| d.permission.code()).collect();
        assert_eq!(codes.len(), MATRIX.len());
    }

    #[test]
    fn every_permission_has_a_section_and_a_title() {
        for d in MATRIX {
            assert!(d.section() != "—" && d.title() != "—", "{}", d.permission.code());
        }
        assert_eq!(Permission::SelfPinChange.def().section(), "Личное");
        for p in [Permission::SalesCustomersView, Permission::StockSuppliersManage] {
            assert_eq!(p.def().section(), "Контрагенты");
        }
        assert_eq!(Permission::SalesPromosManage.def().section(), "Продажи");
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
        assert_eq!(p.default_for(RoleCode::Manager), Grant::Allow);
        let r = Permission::SalesReceiptsView.def();
        assert_eq!(r.default_for(RoleCode::Seller).scope(), "own");
        assert!(Permission::PosReturn.def().seller.require_pin());
        assert_eq!(Permission::HomeView.def().default_for(RoleCode::Custom), Grant::Deny);
    }

    #[test]
    fn default_roles_have_every_required_right() {
        for role in [RoleCode::Owner, RoleCode::Manager, RoleCode::Seller] {
            for d in MATRIX.iter().filter(|d| d.default_for(role).is_granted()) {
                if let Some(need) = d.permission.requires() {
                    let g = need.def().default_for(role);
                    assert!(
                        g.is_granted() && g.scope() == "all",
                        "{role:?}: {}",
                        d.permission.code()
                    );
                }
            }
        }
    }

    #[test]
    fn required_right_is_in_the_same_section() {
        for d in MATRIX {
            if let Some(need) = d.permission.requires() {
                // Карточка поставщика — это его приёмки и остаток: без товаров её не показать.
                if d.permission != Permission::StockSuppliersManage {
                    assert_eq!(need.def().section(), d.section(), "{}", d.permission.code());
                }
                assert_eq!(need.requires(), None);
            }
        }
        assert!(Permission::StaffAccessClose.owner_only());
        assert_eq!(Permission::StaffAccessClose.def().manager, Grant::Deny);
    }

    #[test]
    fn pin_by_default_only_where_a_role_can_turn_it_off() {
        let fixed = [Permission::PosShiftStaffEnd, Permission::SettingsModules];
        for d in MATRIX.iter().filter(|d| !fixed.contains(&d.permission)) {
            assert!(
                !d.owner.require_pin() || d.permission.confirmable(),
                "{}",
                d.permission.code()
            );
        }
        assert!(Permission::all().filter(|p| p.askable()).all(Permission::confirmable));
    }

    #[test]
    fn role_codes() {
        assert_eq!(RoleCode::Owner.as_str(), "owner");
        assert_eq!(RoleCode::Custom.as_str(), "custom");
    }
}
