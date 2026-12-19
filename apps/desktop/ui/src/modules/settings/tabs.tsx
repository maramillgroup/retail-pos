import { createContext, useContext } from "react";
import { SectionTabs } from "@retail/ui-kit";

/** Сотрудник — владелец: вкладка «Связь и копии» (замечание 140 к b1.6). */
export const OwnerContext = createContext(false);

export type SettingsTab = "company" | "roles" | "sync" | "print";

/**
 * Вкладки «Настроек» (макет Roles). Вкладка без права не показывается вовсе (замечание 138 к b1.6); «скоро» — только
 * у того, чего в программе ещё нет. Свой PIN-код и внешний вид — в «Мой профиль» меню магазина (замечание 139),
 * «Связь и копии» («Отвязать этот компьютер») — только владельцу (замечание 140).
 */
export function SettingsTabs({ current, company, roles }: { current: SettingsTab; company: boolean; roles: boolean }) {
  const owner = useContext(OwnerContext);
  return (
    <SectionTabs
      label="Разделы настроек"
      current={current}
      tabs={[
        ...(company ? [{ key: "company", label: "Компания", href: "#/settings/company" }] : []),
        ...(roles ? [{ key: "roles", label: "Роли и права", href: "#/settings" }] : []),
        { key: "print", label: "Печать", href: "#/settings/print" },
        { key: "customers", label: "Клиенты" },
        { key: "assist", label: "Помощник" },
        ...(owner ? [{ key: "sync", label: "Связь и копии", href: "#/settings/sync" }] : []),
        { key: "modules", label: "Модули" },
      ]}
    />
  );
}
