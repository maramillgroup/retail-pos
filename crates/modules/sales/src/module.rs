use contracts::Permission;
use platform::module::Manifest;

/// Продажи (ТЗ §3.7 `sales`, §5.2). Список чеков и поиск покупателя на кассе — права `pos`.
pub const MANIFEST: Manifest = Manifest {
    code: "sales",
    depends_on: &["core", "auth", "catalog", "stock"],
    stage: 1,
    permissions: &[
        Permission::SalesPromosManage,
        Permission::SalesCustomersView,
        Permission::SalesCustomersEdit,
        Permission::SalesCustomersDelete,
        Permission::SalesCustomersEditBirthdate,
        Permission::SalesOrdersManage,
    ],
};
