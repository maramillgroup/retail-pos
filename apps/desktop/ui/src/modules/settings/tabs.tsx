import { createContext, useContext } from "react";
import { SectionTabs, SettingsPages, type SectionTab } from "@retail/ui-kit";
import { useCrumbs } from "../../app/crumbs";
import { historyTab } from "../history/model";
import { tr } from "../../i18n";

/** Права сотрудника для вкладок «Настроек»: вкладка без права не показывается (замечания 138, 303, 304). */
export const SettingsAccess = createContext<string[]>([]);

export type SettingsTab = "company" | "general" | "roles" | "security" | "notify" | "sync" | "print" | "customers" | "look" | "assist" | "history";

/**
 * Вкладки «Настроек» (макет Roles; порядок — ADR-0112). Вкладка без права не показывается вовсе (замечание 138 к b1.6).
 * Свой PIN-код и внешний вид — в «Мой профиль» меню магазина (замечание 139). «Связь и копии» — по праву «Компания»
 * (ТЗ 03-access), «Помощник» — только со своим правом (замечание 304). Путь вверху — «Настройки › <вкладка>»
 * (замечание 415). `phone` — телефон: отвязка у него в «Этом телефоне».
 */
export function settingsTabs(can: string[], phone = false): SectionTab[] {
  const company = can.includes("settings.company");
  return [
    ...(company ? [{ key: "company", label: tr("settings.company"), href: "#/settings/company" }] : []),
    ...(company ? [{ key: "general", label: tr("settings.general"), href: "#/settings/general" }] : []),
    ...(company ? [{ key: "customers", label: tr("settings.sales_and_customers"), href: "#/settings/customers" }] : []),
    ...(can.includes("settings.roles") ? [{ key: "roles", label: tr("settings.roles_and_rights"), href: "#/settings/roles" }] : []),
    // «Конфиденциальность и безопасность» — сразу после «Ролей и прав», перед «Печатью» (замечание 350).
    ...(securityParts(can, phone).length ? [{ key: "security", label: tr("settings.security_section"), href: "#/settings/security" }] : []),
    // Уведомления — у каждого: своя роль и «Мои каналы» (ADR-0046 п. 7).
    { key: "notify", label: tr("kit.notifications"), href: "#/settings/notify" },
    // «Печать» — по праву «Компания» (ТЗ 5.2): без раздела «Настройки» вкладка вела на другой экран (ADR-0081).
    ...(company ? [{ key: "print", label: tr("kit.print"), href: "#/settings/print" }] : []),
    ...(company ? [{ key: "sync", label: tr("settings.link_and_backups"), href: "#/settings/sync" }] : []),
    ...(can.includes("settings.assistant") ? [{ key: "assist", label: tr("settings.assistant"), href: "#/settings/assist" }] : []),
    // Внешний вид — у каждого (право «Внешний вид» есть у всех ролей; ТЗ 1.11, замечание 349).
    { key: "look", label: tr("common.appearance"), href: "#/settings/look" },
    ...(opensSettings(can) ? [historyTab("settings")] : []),
  ];
}

export type SecurityPart = "overview" | "login" | "devices";

/**
 * Части «Конфиденциальности и безопасности» по правам (ADR-0109). «Устройства» на компьютере открыты и по праву
 * «Компания»: там отвязывают этот компьютер — PIN-кодом владельца (замечание 303, ADR-0112).
 */
export function securityParts(can: string[], phone = false): { key: SecurityPart; label: string; href: string }[] {
  const root = "#/settings/security";
  const devices = can.includes("settings.devices") || (!phone && can.includes("settings.company"));
  return [
    ...(can.includes("settings.security")
      ? [
          { key: "overview" as const, label: tr("settings.security_overview"), href: root },
          { key: "login" as const, label: tr("settings.security_login"), href: `${root}/login` },
        ]
      : []),
    ...(devices ? [{ key: "devices" as const, label: tr("settings.devices"), href: `${root}/devices` }] : []),
  ];
}

export type PrintPart = "checks" | "labels" | "docs";

/** Части «Печати» (ADR-0112 п. 10): принтер — рядом с тем, что на нём печатают. */
export function printParts(): { key: PrintPart; label: string; href: string }[] {
  const root = "#/settings/print";
  return [
    { key: "checks", label: tr("sales.checks"), href: root },
    { key: "labels", label: tr("common.labels"), href: `${root}/labels` },
    { key: "docs", label: tr("search.documents"), href: `${root}/docs` },
  ];
}

/** Раздел «Настройки» есть в меню: личные «Уведомления» и «Внешний вид» открываются и без него — из профиля. */
export function opensSettings(can: string[]): boolean {
  return ["settings.company", "settings.roles", "settings.security", "settings.devices", "settings.notify", "settings.assistant"].some((p) => can.includes(p));
}

export function SettingsTabs({ current, company, roles }: { current: SettingsTab; company: boolean; roles: boolean }) {
  const can = useContext(SettingsAccess).filter((p) => p !== "settings.company" && p !== "settings.roles");
  const phone = useContext(SettingsPages) !== null;
  const tabs = settingsTabs([...can, ...(company ? ["settings.company"] : []), ...(roles ? ["settings.roles"] : [])], phone);
  const root = opensSettings(useContext(SettingsAccess)) ? { href: "#/settings" } : {};
  useCrumbs([{ label: tr("settings.settings"), ...root }, { label: tabs.find((t) => t.key === current)?.label ?? "" }]);
  return <SectionTabs label={tr("settings.settings_sections")} current={current} tabs={tabs} />;
}
