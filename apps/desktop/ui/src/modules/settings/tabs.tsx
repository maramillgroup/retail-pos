import { createContext, useContext } from "react";
import { SectionTabs } from "@retail/ui-kit";

/** Сотрудник — владелец: вкладка «Связь и копии» (замечание 140 к b1.6). */
export const OwnerContext = createContext(false);

export type SettingsTab = "company" | "roles" | "notify" | "sync" | "print" | "look";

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
        // Уведомления — у каждого: своя роль и «Мои каналы» (ADR-0046 п. 7).
        { key: "notify", label: "Уведомления", href: "#/settings/notify" },
        { key: "print", label: "Печать", href: "#/settings/print" },
        { key: "customers", label: "Клиенты" },
        { key: "assist", label: "Помощник" },
        ...(owner ? [{ key: "sync", label: "Связь и копии", href: "#/settings/sync" }] : []),
        // Внешний вид — у каждого (право «Внешний вид» есть у всех ролей; ТЗ 1.11, замечание 349).
        { key: "look", label: "Внешний вид", href: "#/settings/look" },
        { key: "modules", label: "Модули" },
      ]}
    />
  );
}
