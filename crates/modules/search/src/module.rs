use platform::module::Manifest;

/// Общий поиск (ТЗ §3.7 `search`). Своих прав нет: каждая группа — по праву своего раздела.
pub const MANIFEST: Manifest = Manifest {
    code: "search",
    depends_on: &["core", "auth", "catalog", "stock", "pos", "sales", "staff"],
    stage: 1,
    permissions: &[],
};
