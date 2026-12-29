import { EmptyState, SectionTabs, type SectionTab } from "@retail/ui-kit";
import { useCrumbs } from "../../app/crumbs";
import { History } from "../history/History";
import { historyTab } from "../history/model";
import { Expenses } from "./Expenses";
import { Profit } from "./Profit";
import { ShiftScreen } from "./ShiftScreen";
import { Shifts } from "./Shifts";
import { tr } from "../../i18n";

/**
 * Раздел «Финансы» (макеты Shifts, Money, Profit): «Касса» — смены, «Расходы», «Прибыль»; вкладки — по правам. Адрес
 * смены — `#/money/shifts/<id>` (сюда же ведёт уведомление «Смена закрыта с расхождением»), расходы статьи за месяц —
 * `#/money/expenses?month=…&category=…` (из «Прибыли»).
 */
export function MoneySection({ session, storeName, hash, permissions, onLock }: { session: string; storeName: string; hash: string; permissions: string[]; onLock: (reason: string | null) => void }) {
  const id = /^#\/money\/shifts\/([0-9a-f-]{36})/.exec(hash)?.[1] ?? null;
  const can = (p: string) => permissions.includes(p);
  const tabs: (SectionTab & { key: string })[] = [
    ...(can("money.cash.view") ? [{ key: "cash", label: tr("kit.till"), href: "#/money/cash" }] : []),
    ...(can("money.expenses.manage") ? [{ key: "expenses", label: tr("money.expenses"), href: "#/money/expenses" }] : []),
    ...(can("money.profit.view") ? [{ key: "profit", label: tr("money.profit"), href: "#/money/profit" }] : []),
  ];
  if (tabs.length) tabs.push(historyTab("money"));
  const asked = hash.split("?")[0].split("/")[2] ?? "";
  const tab = tabs.find((t) => t.key === asked) ?? tabs[0];
  useCrumbs([{ label: tr("common.money") }, { label: tab?.label ?? "" }], !id);
  if (!tab || (id && !can("money.cash.view"))) return <EmptyState text={tr("money.no_right_money")} />;
  if (id) return <ShiftScreen key={id} session={session} storeName={storeName} id={id} checks={can("sales.receipts.view")} onLock={onLock} />;
  return (
    <section className="uk-scr-page">
      <SectionTabs label={tr("money.money_sections")} tabs={tabs} current={tab.key} />
      {tab.key === "history" ? (
        <History session={session} part="money" title={tr("common.money")} storeName={storeName} onLock={onLock} />
      ) : tab.key === "expenses" ? (
        <Expenses key={hash} session={session} storeName={storeName} hash={hash} onLock={onLock} />
      ) : tab.key === "profit" ? (
        <Profit session={session} storeName={storeName} canClose={can("money.month.close")} onLock={onLock} />
      ) : (
        <Shifts session={session} storeName={storeName} profit={can("money.profit.view")} onLock={onLock} />
      )}
    </section>
  );
}
