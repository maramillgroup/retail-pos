use platform::module::Manifest;

/// Уведомления (ТЗ §3.7 `notify`). Свои уведомления видит каждый вошедший сотрудник — без отдельного права.
pub const MANIFEST: Manifest = Manifest {
    code: "notify",
    depends_on: &["core", "auth", "pos"],
    stage: 1,
    permissions: &[],
};
