import { createContext, useContext } from "react";
import { SectionTabs } from "@retail/ui-kit";

/** Права сотрудника для вкладок «Настроек»: вкладка без права не показывается (замечания 138, 303, 304). */
export const SettingsAccess = createContext<string[]>([]);

export type SettingsTab = "company" | "roles" | "notify" | "sync" | "print" | "look";

/**
 * Вкладки «Настроек» (макет Roles). Вкладка без права не показывается вовсе (замечание 138 к b1.6); «скоро» — только
 * у того, чего в программе ещё нет. Свой PIN-код и внешний вид — в «Мой профиль» меню магазина (замечание 139).
 * «Связь и копии» — по праву «Компания» (ТЗ 03-access); «Отвязать этот компьютер» там — только PIN-кодом владельца
 * (ADR-0035 п. 3, замечание 303). «Помощник» и «Модули» — только с их правами (замечание 304).
 */
export function SettingsTabs({ current, company, roles }: { current: SettingsTab; company: boolean; roles: boolean }) {
  const can = useContext(SettingsAccess);
  return (
    <SectionTabs
      label="Разделы настроек"
      current={current}
      tabs={[
        ...(company ? [{ key: "company", label: "Компания", href: "#/settings/company" }] : []),
        ...(roles ? [{ key: "roles", label: "Роли и права", href: "#/settings/roles" }] : []),
        // «PIN и защита» — сразу после «Ролей и прав», перед «Печатью» (замечание 350); экрана ещё нет — «скоро».
        ...(can.includes("settings.security") ? [{ key: "security", label: "PIN и защита" }] : []),
        // Уведомления — у каждого: своя роль и «Мои каналы» (ADR-0046 п. 7).
        { key: "notify", label: "Уведомления", href: "#/settings/notify" },
        { key: "print", label: "Печать", href: "#/settings/print" },
        { key: "customers", label: "Клиенты" },
        ...(can.includes("settings.assistant") ? [{ key: "assist", label: "Помощник" }] : []),
        ...(company ? [{ key: "sync", label: "Связь и копии", href: "#/settings/sync" }] : []),
        // Внешний вид — у каждого (право «Внешний вид» есть у всех ролей; ТЗ 1.11, замечание 349).
        { key: "look", label: "Внешний вид", href: "#/settings/look" },
        ...(can.includes("settings.modules") ? [{ key: "modules", label: "Модули" }] : []),
      ]}
    />
  );
}
