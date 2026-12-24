use contracts::Permission;
use platform::module::Manifest;

/// Персонал (ТЗ §3.7 `staff`): сотрудники, табель, зарплата.
pub const MANIFEST: Manifest = Manifest {
    code: "staff",
    depends_on: &["core", "auth", "catalog", "pos", "sync", "money"],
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
