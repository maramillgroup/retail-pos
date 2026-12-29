use contracts::Permission;
use platform::module::Manifest;

/// Права кассы (ТЗ 5.2; ADR-0038 п. 8 — «Продажа без остатка»).
pub const MANIFEST: Manifest = Manifest {
    code: "pos",
    depends_on: &["core", "auth", "catalog", "stock"],
    stage: 1,
    permissions: &[
        Permission::PosSell,
        Permission::PosCustomerFind,
        Permission::PosShiftOpenClose,
        Permission::PosShiftStaffEnd,
        Permission::PosReturn,
        Permission::PosCashInOut,
        Permission::PosCashOut,
        Permission::PosLineRemove,
        Permission::PosDiscountManual,
        Permission::PosSellNoStock,
    ],
};
