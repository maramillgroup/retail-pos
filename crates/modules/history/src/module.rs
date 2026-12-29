use contracts::Permission;
use platform::module::Manifest;

/// «История» разделов (ADR-0135). Подразделы закрыты правами самих разделов; своё право — видеть действия всех.
pub const MANIFEST: Manifest = Manifest {
    code: "history",
    depends_on: &["core", "auth", "catalog", "stock", "pos", "sales", "money", "staff"],
    stage: 1,
    permissions: &[Permission::StaffHistoryAll],
};
