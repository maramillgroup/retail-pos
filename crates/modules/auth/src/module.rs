use contracts::Permission;
use platform::module::Manifest;

pub const MANIFEST: Manifest = Manifest {
    code: "auth",
    depends_on: &["core"],
    stage: 1,
    permissions: &[
        Permission::SettingsRoles,
        Permission::SettingsSecurity,
        Permission::SettingsDevices,
        Permission::SelfPinChange,
        Permission::SelfLook,
    ],
};
