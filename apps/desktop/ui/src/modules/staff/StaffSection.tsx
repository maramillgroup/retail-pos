import { EmptyState, SectionTabs, type SectionTab } from "@retail/ui-kit";
import type { Me } from "../../api/client";
import { useCrumbs } from "../../app/crumbs";
import { History } from "../history/History";
import { historyTab } from "../history/model";
import { EmployeeScreen } from "./EmployeeScreen";
import { Employees } from "./Employees";
import { TimesheetScreen } from "./TimesheetScreen";
import { tr } from "../../i18n";

/**
 * Раздел «Персонал» (макеты People, EmployeeView, Timesheet; ADR-0050, ADR-0070): «Сотрудники» и «Табель и зарплата» —
 * вкладки по правам, продавцу — только свой табель. Адреса: `#/staff/employees/<id>`, `#/staff/timesheet`.
 */
export function StaffSection({ session, me, hash, onLock }: { session: string; me: Me; hash: string; onLock: (reason: string | null) => void }) {
  const id = /^#\/staff\/employees\/([0-9a-f-]{36})/.exec(hash)?.[1] ?? null;
  const can = (p: string) => me.permissions.includes(p);
  const tabs: (SectionTab & { key: string })[] = [
    ...(can("staff.view") ? [{ key: "employees", label: tr("settings.employees"), href: "#/staff" }] : []),
    ...(can("staff.timesheet.view") ? [{ key: "timesheet", label: tr("settings.timesheet_and_pay"), href: "#/staff/timesheet" }] : []),
  ];
  if (tabs.length) tabs.push(historyTab("staff"));
  const asked = hash.split("?")[0]?.split("/")[2] ?? "";
  const tab = tabs.find((t) => t.key === asked) ?? tabs[0];
  useCrumbs([{ label: tr("kit.staff") }, { label: tab?.label ?? "" }], !id);
  if (!tab || (id && !can("staff.view"))) return <EmptyState text={tr("kit.no_rights")} />;
  if (id) return <EmployeeScreen key={id} session={session} me={me} id={id} onLock={onLock} />;
  return (
    <section className="uk-scr-page">
      <SectionTabs label={tr("staff.sections")} tabs={tabs} current={tab.key} />
      {tab.key === "history" ? (
        <History session={session} part="staff" title={tr("kit.staff")} storeName={me.store_name} onLock={onLock} />
      ) : tab.key === "timesheet" ? (
        <TimesheetScreen session={session} me={me} onLock={onLock} />
      ) : (
        <Employees session={session} me={me} onLock={onLock} />
      )}
    </section>
  );
}
