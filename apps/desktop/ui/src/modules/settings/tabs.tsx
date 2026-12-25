import { createContext, useContext } from "react";
import { SectionTabs, type SectionTab } from "@retail/ui-kit";
import { useCrumbs } from "../../app/crumbs";
import { tr } from "../../i18n";

/** Права сотрудника для вкладок «Настроек»: вкладка без права не показывается (замечания 138, 303, 304). */
export const SettingsAccess = createContext<string[]>([]);

export type SettingsTab = "company" | "roles" | "security" | "notify" | "sync" | "print" | "customers" | "look" | "assist";

/**
 * Вкладки «Настроек» (макет Roles). Вкладка без права не показывается вовсе (замечание 138 к b1.6); «скоро» — только
 * у того, чего в программе ещё нет. Свой PIN-код и внешний вид — в «Мой профиль» меню магазина (замечание 139).
 * «Связь и копии» — по праву «Компания» (ТЗ 03-access); «Отвязать этот компьютер» там — только PIN-кодом владельца
 * (ADR-0035 п. 3, замечание 303). «Помощник» и «Модули» — только с их правами (замечание 304). Путь вверху —
 * «Настройки › <вкладка>» (замечание 415).
 */
export function settingsTabs(can: string[]): SectionTab[] {
  const company = can.includes("settings.company");
  return [
    ...(company ? [{ key: "company", label: tr("settings.company"), href: "#/settings/company" }] : []),
    ...(can.includes("settings.roles") ? [{ key: "roles", label: tr("settings.roles_and_rights"), href: "#/settings/roles" }] : []),
    // «PIN и защита» — сразу после «Ролей и прав», перед «Печатью» (замечание 350).
    ...(can.includes("settings.security") ? [{ key: "security", label: tr("settings.pin_and_security"), href: "#/settings/security" }] : []),
    // Уведомления — у каждого: своя роль и «Мои каналы» (ADR-0046 п. 7).
    { key: "notify", label: tr("kit.notifications"), href: "#/settings/notify" },
    { key: "print", label: tr("kit.print"), href: "#/settings/print" },
    ...(company ? [{ key: "customers", label: tr("common.customers"), href: "#/settings/customers" }] : []),
    ...(can.includes("settings.assistant") ? [{ key: "assist", label: tr("settings.assistant"), href: "#/settings/assist" }] : []),
    ...(company ? [{ key: "sync", label: tr("settings.link_and_backups"), href: "#/settings/sync" }] : []),
    // Внешний вид — у каждого (право «Внешний вид» есть у всех ролей; ТЗ 1.11, замечание 349).
    { key: "look", label: tr("common.appearance"), href: "#/settings/look" },
    ...(can.includes("settings.modules") ? [{ key: "modules", label: tr("settings.modules") }] : []),
  ];
}

export function SettingsTabs({ current, company, roles }: { current: SettingsTab; company: boolean; roles: boolean }) {
  const can = useContext(SettingsAccess).filter((p) => p !== "settings.company" && p !== "settings.roles");
  const tabs = settingsTabs([...can, ...(company ? ["settings.company"] : []), ...(roles ? ["settings.roles"] : [])]);
  const root = company || roles ? { href: "#/settings" } : {};
  useCrumbs([{ label: tr("settings.settings"), ...root }, { label: tabs.find((t) => t.key === current)?.label ?? "" }]);
  return <SectionTabs side label={tr("settings.settings_sections")} current={current} tabs={tabs} />;
}
