use contracts::Permission;
use platform::module::Manifest;

/// Права кассы (ТЗ 5.2; ADR-0038 п. 8 — «Продажа без остатка»). Скидка ко дню рождения и покупатель — В3.
pub const MANIFEST: Manifest = Manifest {
    code: "pos",
    depends_on: &["core", "auth", "catalog", "stock"],
    stage: 1,
    permissions: &[
        Permission::PosSell,
        Permission::PosShiftOpenClose,
        Permission::PosReturn,
        Permission::PosCashInOut,
        Permission::PosDiscountManual,
        Permission::PosSellNoStock,
    ],
};
