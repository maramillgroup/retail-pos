import { ActionRow, Banner, dmy, formatMoney, plural } from "@retail/ui-kit";
import { ActionConfirm } from "@desktop/app/security";
import { api, type PayEntry, type Timesheet, type TimesheetRow } from "@desktop/api/client";
import { sheetOf } from "@desktop/app/listColumns";
import { monthChoices, monthTitle } from "@desktop/modules/money/months";
import { listForm, type PrintForm } from "@desktop/modules/print/PrintExport";
import { DayPanel } from "@desktop/modules/staff/DayPanel";
import { PayPanel } from "@desktop/modules/staff/PayPanel";
import { COLUMNS } from "@desktop/modules/staff/TimesheetScreen";
import { hoursText } from "@desktop/modules/staff/model";
import { checkText, entryBasis, entryTitle, gridSheet, lineText, monthDays, schemeText } from "@desktop/modules/staff/payModel";
import type { Env } from "../app/env";
import { tr, trForms } from "../i18n";
import { card } from "../cards/CardScreen";
import { Rows, cap, dots, facts } from "../cards/rows";
import type { ListDef } from "../lists/ListScreen";
import { PrintRows } from "../lists/PrintRows";
import { Block, Facts, Tag } from "../ui/parts";

const SHIFTS = trForms("pay.shift_forms");
const canPay = (env: Env) => env.can("staff.payroll.pay");
const hours = (minutes: number) => tr("pay.hours_short", { count: hoursText(minutes) });
const shiftsText = (r: TimesheetRow) => dots([`${r.shifts} ${plural(r.shifts, SHIFTS)}`, hours(r.minutes)]);

/** Начисления и табель месяца — теми же листами, что в программе для компьютера. */
function forms(sheet: Timesheet, rows: TimesheetRow[]): PrintForm[] {
  const month = monthTitle(sheet.month);
  return [
    { ...listForm({ title: tr("pay.accruals"), subtitle: month, selected: false, fileName: tr("pay.accruals_file", { month }), table: sheetOf(COLUMNS, rows) }), key: "accruals", title: tr("pay.accruals") },
    { ...listForm({ title: tr("pay.timesheet"), subtitle: month, selected: false, fileName: tr("pay.timesheet_file", { month }), table: gridSheet(sheet, rows) }), key: "timesheet", title: tr("pay.timesheet") },
  ];
}

/** Закрыть месяц или открыть закрытый — с PIN-кодом; после закрытия сразу листы для бухгалтера. */
function askMonth(env: Env, sheet: Timesheet, what: "close" | "reopen", reload: () => void) {
  const month = what === "close" ? sheet.can_close : sheet.can_reopen;
  if (!month) return;
  const unchecked = what === "close" && sheet.can_close_check ? tr("pay.close_unchecked", { count: sheet.can_close_check }) : "";
  env.show((close) => (
    <ActionConfirm group="payroll"
      title={tr(what === "close" ? "money.close_question" : "money.reopen_question", { month: monthTitle(month) })}
      text={[unchecked, tr(what === "close" ? "pay.close_text" : "pay.reopen_text")].filter(Boolean).join(" ")}
      okLabel={tr(what === "close" ? "money.close_month" : "money.reopen_month")}
      reasonLabel={what === "reopen" ? tr("kit.reason") : undefined}
      danger={what === "reopen"}
      onConfirm={async (by, reason) => {
        const next = await (what === "close" ? api.closePayroll(env.session, month, by) : api.reopenPayroll(env.session, month, reason, by));
        reload();
        if (what === "close") env.show((done) => <PrintRows job={{ title: tr("settings.timesheet_and_pay"), sub: monthTitle(month), rows: next.rows.map(view), forms: forms(next, next.rows) }} onClose={done} />);
        else close();
      }}
      onClose={close}
    />
  ));
}

const view = (r: TimesheetRow) => ({
  title: r.name,
  sub: dots([shiftsText(r), r.accrued !== r.due && `${tr("pay.accrued").toLowerCase()} ${formatMoney(r.accrued)}`]),
  value: formatMoney(r.due),
  tag: r.days.some((d) => d.check) ? { text: tr("pay.check_cell"), tone: "warn" as const } : r.due > 0 ? { text: tr("pay.due"), tone: "mute" as const } : r.paid > 0 ? { text: tr("pay.paid"), tone: "ok" as const } : undefined,
  person: true,
});

interface PayRow {
  r: TimesheetRow;
  sheet: Timesheet;
}

/* Табель и зарплата: сотрудник — строка, справа — сколько осталось выплатить. */
export const payroll: ListDef<Timesheet & { shown: TimesheetRow[] }, PayRow> = {
  key: "timesheet",
  icon: "staff",
  load: async (env, f) => {
    const sheet = await api.timesheet(env.session, f.month || thisMonth());
    // Роль — отбор строк; часы для проверки и закрытие месяца — по всем сотрудникам.
    const roles = f.role?.split(";").filter(Boolean) ?? [];
    return { ...sheet, shown: roles.length ? sheet.rows.filter((r) => roles.includes(r.role_id)) : sheet.rows };
  },
  rows: (sheet) => sheet.shown.map((r) => ({ r, sheet })),
  id: ({ r }) => r.user_id,
  match: ({ r }, q) => r.name.toLowerCase().includes(q),
  view: ({ r }) => view(r),
  name: tr("common.employee"),
  fields: [
    { key: "role", label: tr("common.role"), off: true, text: ({ r }) => r.role_name, sort: ({ r }) => r.role_name },
    { key: "shifts", label: tr("m.shifts_hours"), text: ({ r }) => shiftsText(r) },
    { key: "scheme", label: tr("pay.scheme_col"), off: true, named: true, text: ({ r }) => schemeText(r.scheme) },
    { key: "carry", label: tr("pay.carry"), off: true, text: ({ r }) => r.carry !== 0 && `${tr("pay.carry")} ${formatMoney(r.carry)}`, long: ({ r }) => formatMoney(r.carry), sort: ({ r }) => r.carry },
    { key: "accrued", label: tr("pay.accrued"), text: ({ r }) => `${tr("pay.accrued")} ${formatMoney(r.accrued)}`, long: ({ r }) => formatMoney(r.accrued), sort: ({ r }) => r.accrued },
    { key: "paid", label: tr("pay.paid"), text: ({ r }) => r.paid !== 0 && `${tr("pay.paid")} ${formatMoney(r.paid)}`, long: ({ r }) => formatMoney(r.paid), sort: ({ r }) => r.paid },
    { key: "due", label: tr("pay.due"), at: "value" },
    { key: "state", label: tr("kit.status"), at: "tag" },
  ],
  href: ({ r, sheet }) => `#/staff/timesheet/${r.user_id}?month=${sheet.month}`,
  filter: {
    none: { month: "", role: "" },
    forms: trForms("staff.forms"),
    // Без выбора — текущий месяц.
    fields: (sheet) => [
      { key: "month", label: tr("pay.month"), at: "period", type: "one", empty: monthTitle(thisMonth()), options: monthChoices(thisMonth(), 23).slice(1) },
      { key: "role", label: tr("common.role"), at: "who", type: "many", options: [...new Map((sheet?.rows ?? []).map((r) => [r.role_id, r.role_name]))] },
    ],
  },
  sorts: [
    { key: "", label: tr("m.by_name"), by: (a, b) => a.r.name.localeCompare(b.r.name, "ru") },
    { key: "due", label: tr("m.sum_down"), by: (a, b) => b.r.due - a.r.due },
  ],
  print: (rows) => {
    const sheet = rows[0]?.sheet;
    if (!sheet) return null;
    const list = rows.map((x) => x.r);
    return { title: tr("settings.timesheet_and_pay"), sub: monthTitle(sheet.month), rows: list.map(view), forms: forms(sheet, list) };
  },
  top: (sheet, env, reload) => {
    const check = checkText(sheet.rows);
    const pay = canPay(env);
    return (
      <>
        {check && <Banner kind="warn">{tr(pay ? "pay.check_hours" : "pay.check_hours_view", { days: check })}</Banner>}
        {pay && sheet.can_close && (
          <Block>
            <p className="m-note">{tr("pay.can_close", { month: monthTitle(sheet.can_close) })}</p>
            <ActionRow icon="check" onClick={() => askMonth(env, sheet, "close", reload)}>{tr("money.close_month")}</ActionRow>
          </Block>
        )}
        {sheet.closed_at && <p className="m-group">{tr("pay.is_closed", { month: monthTitle(sheet.month) })}</p>}
        {pay && sheet.can_reopen && (
          <Block>
            <ActionRow icon="undo" onClick={() => askMonth(env, sheet, "reopen", reload)}>{`${tr("money.reopen_month")}: ${monthTitle(sheet.can_reopen)}`}</ActionRow>
          </Block>
        )}
      </>
    );
  },
};

const thisMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

const WEEKDAYS = [tr("kit.sun"), tr("kit.mon"), tr("kit.tue"), tr("kit.wed"), tr("kit.thu"), tr("kit.fri"), tr("kit.sat")];
const weekday = (day: string) => (WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()] ?? "").toLowerCase();

/* Зарплата сотрудника за месяц: расчёт, дни табеля, выплаты. */
export const Payroll = card<{ sheet: Timesheet; r: TimesheetRow }>(
  async (env, id, query) => {
    const sheet = await api.timesheet(env.session, query.get("month") ?? "");
    const r = sheet.rows.find((x) => x.user_id === id);
    if (!r) throw new Error(tr("kit.nothing_found"));
    return { sheet, r };
  },
  ({ sheet, r }, env, reload) => {
    const pay = canPay(env);
    const saved = (close: () => void) => (text: string) => {
      close();
      env.toast(text);
      reload();
    };
    const payOut = () =>
      env.show((close) => (
        <PayPanel session={env.session} rows={sheet.rows} user={r.user_id} month={sheet.month} current={sheet.today.slice(0, 7)} me={env.me.display_name} onSaved={(_, text) => saved(close)(text)} onClose={close} onLock={env.onLock} />
      ));
    const cancel = (e: PayEntry) =>
      env.show((close) => (
        <ActionConfirm group="payroll"
          title={tr("pay.cancel_question", { entry: entryTitle(e), sum: formatMoney(Math.abs(e.amount)) })}
          text={e.method === "cash" ? tr("pay.cancel_cash_text") : e.method ? tr("pay.cancel_text") : entryBasis(e)}
          okLabel={tr("pay.cancel_entry")}
          onConfirm={async (by) => {
            await api.cancelPayEntry(env.session, e.id, by);
            saved(close)(tr("pay.cancelled"));
          }}
          onClose={close}
        />
      ));
    const day = (key: string) =>
      env.show((close) => <DayPanel session={env.session} user={r.user_id} name={r.name} day={key} canFix={pay} check={r.days.find((d) => d.date === key && d.check)?.minutes ?? null} onSaved={saved(close)} onClose={close} onLock={env.onLock} />);
    const at = new Map(r.days.map((d) => [d.date, d]));
    const lines = [
      ...(r.carry ? [{ key: "carry", row: { title: tr(r.carry > 0 ? "pay.debt_before" : "pay.overpaid_before"), value: formatMoney(r.carry) } }] : []),
      ...r.lines.map((l, i) => ({ key: `${l.kind}${i}`, row: { title: lineText(l), value: formatMoney(l.amount) } })),
      ...r.entries.filter((e) => e.kind === "bonus" || e.kind === "deduction").map((e) => ({ key: e.id, row: { title: entryTitle(e), sub: entryBasis(e), value: formatMoney(e.amount) } })),
    ];
    return {
      kind: monthTitle(sheet.month),
      title: r.name,
      top: (
        <div className="m-price">
          <b>{formatMoney(r.due)}</b>
          <Tag tone={r.due > 0 ? "warn" : "ok"}>{tr("pay.due")}</Tag>
        </div>
      ),
      sections: [
        {
          key: "calc",
          title: tr("m.pay_calc"),
          bare: true,
          body: (
            <>
              <Block label={tr("m.totals")}>
                <Facts items={facts([[tr("pay.accrued"), formatMoney(r.accrued)], [tr("pay.paid"), formatMoney(r.paid)], [tr("pay.due"), formatMoney(r.due)], [tr("pay.shifts_col"), String(r.shifts)], [tr("staff.hours"), hoursText(r.minutes)], [tr("pay.scheme"), schemeText(r.scheme)]])} />
              </Block>
              <h2 className="m-group">{tr("m.pay_made_of")}</h2>
              <Rows rows={lines} empty={tr("pay.slip_empty")} />
            </>
          ),
        },
        {
          key: "days",
          title: tr("pay.timesheet"),
          bare: true,
          body: (
            <Rows
              empty={tr("m.empty_list")}
              rows={monthDays(sheet.month, sheet.today)
                .filter((d) => !d.future)
                .reverse()
                .map((d) => {
                  const x = at.get(d.key);
                  const text = !x ? "—" : x.kind === "sick" ? cap(tr("pay.sick")) : x.kind === "off" ? cap(tr("pay.off")) : hours(x.minutes);
                  return {
                    key: d.key,
                    row: {
                      title: `${dmy(d.key).slice(0, 5)}, ${weekday(d.key)}`,
                      value: text,
                      tag: x?.check ? { text: tr("pay.check_cell"), tone: "warn" as const } : x?.open ? { text: tr("staff.on_shift"), tone: "ok" as const } : x?.corrected ? { text: tr("pay.corrected"), tone: "mute" as const } : undefined,
                    },
                    onOpen: () => day(d.key),
                  };
                })}
            />
          ),
        },
        {
          key: "paid",
          title: tr("m.pay_entries"),
          bare: true,
          body: (
            <Rows
              empty={tr("m.empty_list")}
              rows={r.entries.map((e) => ({
                key: e.id,
                row: { title: entryTitle(e), sub: dots([dmy(e.date), entryBasis(e) === "—" ? null : entryBasis(e), e.author]), value: formatMoney(e.amount), icon: "money" as const },
                onOpen: pay && !e.till ? () => cancel(e) : undefined,
              }))}
            />
          ),
        },
      ],
      actions: pay ? [{ icon: "money", label: tr("pay.pay"), short: tr("pay.pay"), onClick: payOut }] : [],
      share: (close) => <PrintRows job={{ title: r.name, sub: monthTitle(sheet.month), rows: [...lines.map((l) => l.row), { title: tr("pay.due"), value: formatMoney(r.due) }], forms: forms(sheet, [r]) }} onClose={close} />,
    };
  },
);
