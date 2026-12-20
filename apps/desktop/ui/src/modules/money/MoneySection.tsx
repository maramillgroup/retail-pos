import { EmptyState, SectionTabs, type SectionTab } from "@retail/ui-kit";
import { useCrumbs } from "../../app/crumbs";
import { ShiftScreen } from "./ShiftScreen";
import { Shifts } from "./Shifts";

/**
 * Раздел «Деньги» (макет Shifts): «Касса» — смены; «Расходы», «Прибыль» — «скоро» (В5). Адрес смены —
 * `#/money/shifts/<id>` (сюда же ведёт уведомление «Смена закрыта с расхождением»).
 */
export function MoneySection({ session, hash, permissions, onLock }: { session: string; hash: string; permissions: string[]; onLock: (reason: string | null) => void }) {
  const id = /^#\/money\/shifts\/([0-9a-f-]{36})/.exec(hash)?.[1] ?? null;
  const tabs: SectionTab[] = [
    { key: "cash", label: "Касса", href: "#/money" },
    { key: "expenses", label: "Расходы" },
    { key: "profit", label: "Прибыль" },
  ];
  useCrumbs([{ label: "Деньги" }, { label: "Касса" }], !id);
  if (!permissions.includes("money.cash.view")) return <EmptyState text="Нет права «Деньги: касса, смены». Обратитесь к владельцу" />;
  if (id) return <ShiftScreen key={id} session={session} id={id} onLock={onLock} />;
  return (
    <section className="uk-scr-page">
      <SectionTabs label="Разделы денег" tabs={tabs} current="cash" />
      <Shifts session={session} onLock={onLock} />
    </section>
  );
}
