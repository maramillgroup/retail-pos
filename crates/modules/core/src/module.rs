use contracts::Permission;
use platform::module::Manifest;

pub const MANIFEST: Manifest = Manifest {
    code: "core",
    depends_on: &[],
    stage: 1,
    permissions: &[Permission::SettingsCompany, Permission::SettingsModules],
};
