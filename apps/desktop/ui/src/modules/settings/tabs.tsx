import { SectionTabs } from "@retail/ui-kit";

export type SettingsTab = "company" | "roles" | "security" | "sync";

/**
 * Вкладки «Настроек» (макет Roles): настоящие — «Компания», «Роли и права», «PIN и защита» (смена своего PIN-кода),
 * «Связь и копии» («Отвязать этот компьютер»; замечание 62 к b1.6); остальные — «скоро».
 */
export function SettingsTabs({ current, company, roles }: { current: SettingsTab; company: boolean; roles: boolean }) {
  return (
    <SectionTabs
      label="Разделы настроек"
      current={current}
      tabs={[
        { key: "company", label: "Компания", href: company ? "#/settings/company" : undefined },
        { key: "roles", label: "Роли и права", href: roles ? "#/settings" : undefined },
        { key: "security", label: "PIN и защита", href: "#/settings/security" },
        { key: "print", label: "Печать" },
        { key: "customers", label: "Клиенты" },
        { key: "assist", label: "Помощник" },
        { key: "sync", label: "Связь и копии", href: company ? "#/settings/sync" : undefined },
        { key: "look", label: "Внешний вид" },
        { key: "modules", label: "Модули" },
      ]}
    />
  );
}
