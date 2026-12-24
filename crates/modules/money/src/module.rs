use contracts::Permission;
use platform::module::Manifest;

/// Деньги (ТЗ §5.2). «Касса» раздела (смены) читает `pos`; право на неё объявлено здесь.
pub const MANIFEST: Manifest = Manifest {
    code: "money",
    depends_on: &["core", "auth", "catalog", "stock", "pos", "sync"],
    stage: 1,
    permissions: &[
        Permission::MoneyCashView,
        Permission::MoneyExpensesManage,
        Permission::MoneyProfitView,
        Permission::MoneyMonthClose,
    ],
};
