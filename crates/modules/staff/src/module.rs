use contracts::Permission;
use platform::module::Manifest;

/// Персонал (ТЗ §3.7 `staff`). Табель и выплаты — права объявлены, экраны появятся в В5.
pub const MANIFEST: Manifest = Manifest {
    code: "staff",
    depends_on: &["core", "auth", "pos"],
    stage: 1,
    permissions: &[
        Permission::StaffView,
        Permission::StaffEdit,
        Permission::StaffBadges,
        Permission::StaffAccessClose,
        Permission::StaffPersonalView,
        Permission::StaffTimesheetView,
        Permission::StaffPayrollPay,
    ],
};
