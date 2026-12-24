use contracts::Permission;
use platform::module::Manifest;

/// Резервные копии и выгрузка всех данных (ТЗ §3.7 `backup`, §9.9).
pub const MANIFEST: Manifest = Manifest {
    code: "backup",
    depends_on: &["core", "auth", "sync", "notify"],
    stage: 1,
    permissions: &[Permission::SettingsBackupRestore],
};
