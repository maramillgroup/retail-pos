import { useContext, useEffect, useState } from "react";
import { SettingsPages, type NumberSettings } from "@retail/ui-kit";
import type { Me, SecuritySettings } from "../../api/client";
import { replaceHash } from "../../app/nav";
import { CompanyPage } from "./CompanyPage";
import { CustomersPage } from "./CustomersPage";
import { GeneralPage } from "./GeneralPage";
import { PrintPage } from "./PrintPage";
import { RolesPage } from "./Roles";
import { SecurityPage } from "./SecurityPage";
import { SyncPage } from "./SyncPage";
import { SettingsAccess, SettingsTabs, settingsTabs } from "./tabs";
import { History } from "../history/History";
import { tr } from "../../i18n";

/** «Настройки»: вкладка — по адресу, без адреса или без права — первая доступная сотруднику. */
export function SettingsSection({
  session,
  permissions,
  onLock,
  onNumbers,
  onSecurity,
  onStore,
  onUnlink,
  owner,
  storeName,
}: {
  session: string;
  permissions: string[];
  owner: boolean;
  onLock: (reason: string | null) => void;
  onNumbers: (n: NumberSettings) => void;
  onSecurity: (s: SecuritySettings) => void;
  onStore: (p: Partial<Pick<Me, "store_name" | "store_logo">>) => void;
  onUnlink: () => void;
  storeName: string;
}) {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const on = () => setHash(window.location.hash);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const company = permissions.includes("settings.company");
  const roles = permissions.includes("settings.roles");
  // Свой PIN-код — в «Мой профиль» (замечание 139 к b1.6). Вкладки без права нет — открывается первая доступная (замечание 345, ADR-0081).
  const phone = useContext(SettingsPages) !== null;
  const tabs = settingsTabs(permissions, phone).filter((t) => t.href);
  // «Устройства» были отдельной вкладкой: прежний адрес открывает их в «Конфиденциальности и безопасности».
  // «Подтверждения» теперь у каждой роли (ADR-0119): прежний адрес открывает «Роли и права».
  const confirms = hash.startsWith("#/settings/security/confirm");
  const at = confirms && roles ? "#/settings/roles" : hash.startsWith("#/settings/devices") ? "#/settings/security" : hash;
  const open = tabs.find((t) => t.href && at.startsWith(t.href)) ?? tabs[0];
  // «Уведомления», «Помощник» и «Внешний вид» показывает каркас по своему адресу.
  const elsewhere = ["notify", "assist", "look"].includes(open.key) || (confirms && roles) ? open.href : null;
  useEffect(() => {
    if (elsewhere) replaceHash(elsewhere);
  }, [elsewhere]);
  const page =
    open.key === "sync" ? (
      <SyncPage session={session} owner={owner} roles={roles} canRestore={permissions.includes("settings.backup.restore")} />
    ) : open.key === "security" ? (
      <SecurityPage session={session} company={company} roles={roles} own={owner} hash={hash} onSecurity={onSecurity} storeName={storeName} onUnlink={onUnlink} />
    ) : open.key === "print" ? (
      <PrintPage session={session} roles={roles} company={company} storeName={storeName} hash={hash} />
    ) : open.key === "customers" ? (
      <CustomersPage session={session} storeName={storeName} roles={roles} />
    ) : open.key === "roles" ? (
      <RolesPage session={session} owner={owner} onLock={onLock} canCompany={company} />
    ) : open.key === "company" ? (
      <CompanyPage session={session} canRoles={roles} onStore={onStore} />
    ) : open.key === "general" ? (
      <GeneralPage session={session} roles={roles} onNumbers={onNumbers} />
    ) : open.key === "history" ? (
      <section className="uk-scr-page">
        <SettingsTabs current="history" company={company} roles={roles} />
        <History session={session} part="settings" title={tr("settings.settings")} storeName={storeName} onLock={onLock} />
      </section>
    ) : null;
  return <SettingsAccess.Provider value={permissions}>{page}</SettingsAccess.Provider>;
}
