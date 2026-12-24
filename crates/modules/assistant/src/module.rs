use contracts::Permission;
use platform::module::Manifest;

/// Помощник (ТЗ §6.9, §9.8): чат с инструментами, приёмка по фото накладной, база знаний, обращения.
pub const MANIFEST: Manifest = Manifest {
    code: "assistant",
    depends_on: &["core", "auth", "catalog", "stock", "pos", "sync", "notify"],
    stage: 1,
    permissions: &[
        Permission::AiChat,
        Permission::AiDialogsAll,
        Permission::AiKbEdit,
        Permission::AiTicketsAll,
        Permission::SettingsAssistant,
    ],
};
