import { formatMoney } from "@retail/ui-kit";
import { api, type ExpenseDue, type ExpenseList, type ShiftList } from "@desktop/api/client";
import { noText } from "@desktop/app/docNumber";
import { monthTitle } from "@desktop/modules/money/months";
import { hhmm } from "@desktop/modules/pos/time";
import { useEnv } from "../app/env";
import { dueKey } from "../app/NewForm";
import { go } from "../app/nav";
import { dots } from "../cards/rows";
import { tr } from "../i18n";
import { Block, Btn, Kpis } from "../ui/parts";
import { say } from "./actions";

/** «Финансы › Касса»: открыта ли смена, наличные и число смен — над списком, как на компьютере. */
export function ShiftsTop({ list, period }: { list: ShiftList; period: boolean }) {
  const now = list.current;
  return (
    <Kpis
      label={tr("money.till_now")}
      items={[
        {
          label: tr("common.now"),
          value: tr(now ? "money.shift_is_open" : "money.shift_is_closed"),
          sub: now ? dots([tr("money.since_opened", { openedAt: hhmm(now.opened_at), closedAt: "" }), now.staff.join(", ")]) : tr("money.opens_in_pos"),
        },
        { label: tr("money.cash_in_till"), value: list.cash_now === null ? "—" : formatMoney(list.cash_now), sub: tr("money.by_program_data") },
        { label: tr(period ? "money.shifts_in_period" : "money.shifts_total"), value: String(list.period_count), sub: tr("money.with_difference", { monthDiff: list.period_diff }) },
      ]}
    />
  );
}

/** «Финансы › Расходы»: наличные, расходы и прибыль месяца, напоминания о ежемесячных расходах. */
export function ExpensesTop({ list, reload }: { list: ExpenseList; reload: () => void }) {
  const month = monthTitle(list.month);
  return (
    <>
      <Kpis
        label={tr("common.money")}
        items={[
          { label: tr("money.cash_in_till"), value: list.cash_now === null ? "—" : formatMoney(list.cash_now), sub: list.cash_now === null ? tr("money.shift_is_closed") : list.cash_shift === null ? tr("money.by_program_data") : tr("common.shift_no", { shift: noText(list.cash_shift) }) },
          { label: tr("money.month_expenses"), value: formatMoney(list.month_expenses), sub: month },
          ...(list.month_profit === null ? [] : [{ label: tr("money.net"), value: formatMoney(list.month_profit), sub: month }]),
        ]}
      />
      {list.due.map((d) => (
        <Due key={dueKey(d)} due={d} reload={reload} />
      ))}
    </>
  );
}

function Due({ due: d, reload }: { due: ExpenseDue; reload: () => void }) {
  const env = useEnv();
  const run = (ask: Promise<unknown>) => void ask.then(reload, (e: unknown) => say(env, e, tr("common.save_failed")));
  const text = tr("money.due_text", { category: d.category, month: monthTitle(d.month), sum: formatMoney(d.amount) });
  return (
    <Block label={text}>
      <p className="m-due">{text}</p>
      <div className="m-two">
        <Btn kind="main" onClick={() => go(`#/money/expenses?new=1&due=${dueKey(d)}`)}>
          {tr("money.due_add")}
        </Btn>
        <Btn onClick={() => run(api.skipExpense(env.session, { plan_id: d.plan_id, month: d.month }))}>{tr("money.due_skip")}</Btn>
      </div>
      <Btn onClick={() => run(api.stopExpense(env.session, d.plan_id))}>{tr("money.due_stop")}</Btn>
    </Block>
  );
}
