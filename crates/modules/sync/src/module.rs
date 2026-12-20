use platform::module::Manifest;

/// Обмен ПК с сервером учёта (ТЗ §3.7 `sync`): своих прав нет — маршруты для зарегистрированного компьютера.
pub const MANIFEST: Manifest = Manifest {
    code: "sync",
    depends_on: &["core", "auth", "catalog", "stock", "pos"],
    stage: 1,
    permissions: &[],
};
