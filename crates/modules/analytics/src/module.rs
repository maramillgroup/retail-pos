use contracts::Permission;
use platform::module::Manifest;

/// Главная и Аналитика (ТЗ §5.2).
pub const MANIFEST: Manifest = Manifest {
    code: "analytics",
    depends_on: &["core", "auth", "catalog", "stock", "pos", "money"],
    stage: 1,
    permissions: &[
        Permission::HomeView,
        Permission::HomeProfit,
        Permission::AnalyticsView,
        Permission::AnalyticsViewCost,
    ],
};
