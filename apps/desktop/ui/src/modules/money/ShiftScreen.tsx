import { useEffect, useState } from "react";
import { Banner, CardScreen, DataTable, DocHeader, DocSection, DocTotals, Skeleton, StatusPill, formatDateTime, formatMoney, plural, type Column } from "@retail/ui-kit";
import { api, RequestError, type CashMove, type CheckSummary, type ShiftDetail } from "../../api/client";
import { useCrumbs } from "../../app/crumbs";

const CHECKS: [string, string, string] = ["чек", "чека", "чеков"];

/**
 * Смена (макет ShiftView): шапка, «Открыла / Закрыла», итоги плашками, «Наличные за смену», «Чеки смены». Сюда ведёт
 * уведомление «Смена закрыта с расхождением» (ADR-0046). Список «Деньги › Смены» — замечание 274.
 */
export function ShiftScreen({ session, id, onLock }: { session: string; id: string; onLock: (reason: string | null) => void }) {
  const [d, setD] = useState<ShiftDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setD(null);
    api
      .shiftDetail(session, id)
      .then(setD)
      .catch((e: unknown) => {
        if (e instanceof RequestError && e.status === 401) return onLock(null);
        setError(e instanceof RequestError ? (e.status === 404 ? "Смена не найдена" : e.message) : "Не удалось загрузить смену");
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, id]);
  const r = d?.report;
  useCrumbs([{ label: "Деньги" }, { label: r ? `Смена № ${r.shift.number}` : "Смена" }]);
  if (error) return <Banner kind="error">{error}</Banner>;
  if (!d || !r) return <Skeleton />;
  const s = r.shift;
  const day = formatDateTime(s.opened_at).split(",")[0];
  const hm = (iso: string | null) => (iso ? formatDateTime(iso).split(", ")[1] : "");
  const cashCols: Column<CashMove>[] = [
    { key: "at", title: "Время", render: (m) => (m.to ? `${hm(m.at)}–${hm(m.to)}` : hm(m.at)) },
    { key: "what", title: "Что", render: (m) => m.what },
    { key: "who", title: "Сотрудник", render: (m) => m.who || "—" },
    { key: "why", title: "Причина", wrap: true, render: (m) => m.reason || "—" },
    { key: "sum", title: "Сумма", align: "right", render: (m) => (m.amount > 0 && !m.balance ? `+${formatMoney(m.amount)}` : formatMoney(m.amount)) },
  ];
  const checkCols: Column<CheckSummary>[] = [
    { key: "at", title: "Время", render: (c) => hm(c.at) },
    { key: "no", title: "Чек", render: (c) => `№ ${c.number ?? ""}${c.kind === "return" ? "‑В" : ""}` },
    { key: "kind", title: "Тип", render: (c) => (c.kind === "return" ? "Возврат" : "Продажа") },
    { key: "seller", title: "Продавец", render: (c) => c.seller ?? "—" },
    { key: "pay", title: "Оплата", render: (c) => ({ cash: "Наличные", card: "Карта", mixed: "Смешанная" })[c.pay] ?? "—" },
    { key: "sum", title: "Сумма", align: "right", render: (c) => (c.kind === "return" ? `−${formatMoney(c.total)}` : formatMoney(c.total)) },
  ];
  const returns = d.checks.filter((c) => c.kind === "return").length;
  const diff = r.cash_diff;
  const diffText = diff === null ? "—" : diff === 0 ? "сходится" : diff < 0 ? `−${formatMoney(-diff)} недостача` : `+${formatMoney(diff)} излишек`;
  return (
    <CardScreen
      header={
        <DocHeader
          title={`Смена № ${s.number} · ${day}`}
          status={<StatusPill kind={s.status === "closed" ? "mute" : "ok"}>{s.status === "closed" ? "Закрыта" : "Открыта"}</StatusPill>}
          meta={`с ${hm(s.opened_at)}${d.closed_at ? ` до ${hm(d.closed_at)}` : ""}`}
          actions={null}
        />
      }
      fields={[
        ["Открыла", `${s.opened_by} · ${hm(s.opened_at)}`],
        ["Закрыла", d.closed_by ? `${d.closed_by} · ${hm(d.closed_at)}` : "—"],
        ["В кассе на начало", formatMoney(s.cash_start)],
        ["В кассе на конец, по программе", formatMoney(r.cash_expected)],
        ["Посчитано при закрытии", r.cash_counted === null ? "—" : formatMoney(r.cash_counted)],
        ["Причина расхождения", d.diff_reason ?? "—"],
        ["Z-отчёт", r.z_sum === null ? "не введён" : `${formatMoney(r.z_sum)}${d.z_number ? ` · ${d.z_number}` : ""}`],
      ]}
    >
      {/* Возвраты отдельно, суммы сходятся: продажи − возвраты = выручка; наличными и картой — за вычетом возвратов
          (замечание 356). */}
      <DocTotals
        items={[
          { label: "Продажи", value: `${formatMoney(s.sales_total)} · ${s.sales_count} ${plural(s.sales_count, CHECKS)}` },
          { label: "Возвраты", value: `${s.returns_total > 0 ? "−" : ""}${formatMoney(s.returns_total)} · ${returns} ${plural(returns, CHECKS)}` },
          { label: "Выручка", value: formatMoney(r.revenue) },
          { label: "Наличными", value: formatMoney(r.sales_cash - r.returns_cash) },
          { label: "Картой", value: formatMoney(r.sales_card - r.returns_card) },
          { label: "Расхождение", value: diffText },
        ]}
      />
      <DocSection title="Наличные за смену" label="Наличные за смену">
        <DataTable caption="Наличные за смену" columns={cashCols} rows={d.cash} rowKey={(m) => `${m.at}${m.what}${m.amount}`} />
      </DocSection>
      <DocSection title={`Чеки смены · ${d.checks.length}`} label="Чеки смены">
        <DataTable caption="Чеки смены" columns={checkCols} rows={d.checks} rowKey={(c) => c.id} />
      </DocSection>
    </CardScreen>
  );
}
