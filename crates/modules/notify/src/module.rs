use contracts::Permission;
use platform::module::Manifest;

/// Уведомления (ТЗ §3.7 `notify`). Свои уведомления и «Мои устройства» — у каждого вошедшего сотрудника без отдельного
/// права; выбор роли, порог и уровень в «Настройки › Уведомления» — право «Настройки уведомлений» (ADR-0046 п. 7).
pub const MANIFEST: Manifest = Manifest {
    code: "notify",
    depends_on: &["core", "auth", "pos"],
    stage: 1,
    permissions: &[Permission::SettingsNotify],
};
