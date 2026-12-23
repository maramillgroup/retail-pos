use contracts::Permission;
use platform::module::Manifest;

/// Права складских документов (ТЗ 5.2). Права товаров, поставщиков и мест объявляет catalog (ADR-0007).
pub const MANIFEST: Manifest = Manifest {
    code: "stock",
    depends_on: &["core", "auth", "catalog"],
    stage: 1,
    permissions: &[
        Permission::StockReceiptDraft,
        Permission::StockReceiptPost,
        Permission::StockWriteoffDraft,
        Permission::StockWriteoffPost,
        Permission::StockInventoryCount,
        Permission::StockInventoryPost,
        Permission::StockRevalueDraft,
        Permission::StockRevaluePost,
        Permission::StockUnpost,
        // Печать этикеток отмечается в документе склада; модуль print (шаблоны, принтеры) — без своих прав в В1.
        Permission::StockLabelsPrint,
    ],
};
