import { SectionTabs } from "@retail/ui-kit";

/** Вкладки «Настроек» (макет Roles): настоящие — «Компания» и «Роли и права», остальные — «скоро». */
export function SettingsTabs({ current, company, roles }: { current: "company" | "roles"; company: boolean; roles: boolean }) {
  return (
    <SectionTabs
      label="Разделы настроек"
      current={current}
      tabs={[
        { key: "company", label: "Компания", href: company ? "#/settings/company" : undefined },
        { key: "roles", label: "Роли и права", href: roles ? "#/settings" : undefined },
        { key: "security", label: "PIN и защита" },
        { key: "print", label: "Печать" },
        { key: "customers", label: "Клиенты" },
        { key: "assist", label: "Помощник" },
        { key: "sync", label: "Связь и копии" },
        { key: "look", label: "Внешний вид" },
        { key: "modules", label: "Модули" },
      ]}
    />
  );
}
