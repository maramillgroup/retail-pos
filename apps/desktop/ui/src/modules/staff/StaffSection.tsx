import { SectionTabs, type SectionTab } from "@retail/ui-kit";
import type { Me } from "../../api/client";
import { useCrumbs } from "../../app/crumbs";
import { EmployeeScreen } from "./EmployeeScreen";
import { Employees } from "./Employees";
import { tr } from "../../i18n";

/**
 * Раздел «Персонал» (макеты People, EmployeeView; ADR-0050): «Сотрудники»; «Табель и зарплата» — «скоро» (В5).
 * Адрес карточки — `#/staff/employees/<id>`.
 */
export function StaffSection({ session, me, hash, onLock }: { session: string; me: Me; hash: string; onLock: (reason: string | null) => void }) {
  const id = /^#\/staff\/employees\/([0-9a-f-]{36})/.exec(hash)?.[1] ?? null;
  const tabs: SectionTab[] = [
    { key: "employees", label: tr("settings.employees"), href: "#/staff" },
    { key: "timesheet", label: tr("settings.timesheet_and_pay") },
  ];
  useCrumbs([{ label: tr("kit.staff") }, { label: tr("settings.employees") }], !id);
  if (id) return <EmployeeScreen key={id} session={session} me={me} id={id} onLock={onLock} />;
  return (
    <section className="uk-scr-page">
      <SectionTabs label={tr("staff.sections")} tabs={tabs} current="employees" />
      <Employees session={session} me={me} onLock={onLock} />
    </section>
  );
}
