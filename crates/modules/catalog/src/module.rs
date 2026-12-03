use contracts::Permission;
use platform::module::Manifest;

/// Права `stock.products.*` и `stock.suppliers.*` объявляет catalog (ТЗ 5.1); места хранения перешли
/// в catalog по ADR-0007, поэтому и `stock.places.manage`.
pub const MANIFEST: Manifest = Manifest {
    code: "catalog",
    depends_on: &["core", "auth"],
    stage: 1,
    permissions: &[
        Permission::StockProductsView,
        Permission::StockProductsViewCost,
        Permission::StockProductsEdit,
        Permission::StockSuppliersManage,
        Permission::StockPlacesManage,
    ],
};
