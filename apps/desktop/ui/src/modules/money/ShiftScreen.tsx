import { useEffect, useState } from "react";
import {
  Banner,
  Button,
  CardScreen,
  DataTable,
  Dialog,
  DocHeader,
  DocSection,
  DocTotals,
  MoneyInput,
  Skeleton,
  StatusPill,
  TextField,
  formatDateTime,
  formatMoney,
  moneyRules,
  parseMoneyField,
  plural,
  useNumbers,
  type Column,
} from "@retail/ui-kit";
import { api, RequestError, type CashMove, type CheckSummary, type ShiftDetail } from "../../api/client";
import { useCrumbs } from "../../app/crumbs";

const CHECKS: [string, string, string] = ["чек", "чека", "чеков"];

/**
 * Смена (макет ShiftView): шапка, «Открыла / Закрыла», итоги плашками, «Наличные за смену», «Чеки смены». Сюда ведёт
 * уведомление «Смена закрыта с расхождением» (ADR-0046) и строка списка «Деньги › Касса» (замечания 274 / 324).
 */
export function ShiftScreen({ session, id, onLock }: { session: string; id: string; onLock: (reason: string | null) => void }) {
  const [d, setD] = useState<ShiftDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zOpen, setZOpen] = useState(false);
  const [tick, setTick] = useState(0);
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
  }, [session, id, tick]);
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
          actions={
            s.status === "closed" && r.z_sum === null ? (
              <Button variant="secondary" onClick={() => setZOpen(true)}>
                Дописать Z-отчёт
              </Button>
            ) : null
          }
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
      {zOpen && (
        <ZDialog
          session={session}
          id={id}
          onDone={() => {
            setZOpen(false);
            setTick((t) => t + 1);
          }}
          onClose={() => setZOpen(false)}
        />
      )}
    </CardScreen>
  );
}

/** Z-отчёт внешней кассы для закрытой смены (ADR-0040 п. 1): сумма и номер; запись — в журнал действий сервера. */
function ZDialog({ session, id, onDone, onClose }: { session: string; id: string; onDone: () => void; onClose: () => void }) {
  const rules = moneyRules(useNumbers());
  const [sum, setSum] = useState("");
  const [no, setNo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const v = parseMoneyField(sum, rules);
    if (v === null) return setError("Введите сумму Z-отчёта");
    try {
      await api.setShiftZ(session, id, { z_sum: v, z_number: no.trim() || null });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось сохранить Z-отчёт");
    }
  };
  return (
    <Dialog title="Z-отчёт смены" onClose={onClose}>
      <label className="uk-field">
        <span className="uk-field__label">Сумма Z-отчёта</span>
        <MoneyInput value={sum} onChange={setSum} aria-label="Сумма Z-отчёта" />
      </label>
      <TextField label="Номер Z-отчёта" value={no} onChange={(e) => setNo(e.target.value)} />
      {error && (
        <span className="uk-field__error" role="alert">
          {error}
        </span>
      )}
      <div className="uk-dialog__actions">
        <Button onClick={onClose}>Отмена</Button>
        <Button variant="primary" onClick={() => void save()}>
          Сохранить
        </Button>
      </div>
    </Dialog>
  );
}
