import { useEffect, useState, type ReactNode } from "react";
import { Banner, CardScreen, DataTable, DocHeader, DocSection, DocTotals, Skeleton, StatusPill, formatDateTime, formatMoney, plural, type Column } from "@retail/ui-kit";
import { api, RequestError, type CheckLineView, type CheckView } from "../../api/client";
import { useCrumbs } from "../../app/crumbs";
import { receiptNo } from "./Receipts";

const PAY_TEXT: Record<string, string> = { cash: "Наличные", card: "Карта" };
const PAIRS: [string, string, string] = ["пара", "пары", "пар"];

/**
 * Чек из «Продажи › Чеки» (макет CheckView; замечания 274 / 324): продавец, кассир, смена, фискальный чек, товары,
 * итоги и оплата, связанные возвраты. Пробитый чек не изменяется — ошибку исправляют возвратом в кассе.
 */
export function ReceiptScreen({ session, id, onLock }: { session: string; id: string; onLock: (reason: string | null) => void }) {
  const [c, setC] = useState<CheckView | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setC(null);
    api
      .receipt(session, id)
      .then(setC)
      .catch((e: unknown) => {
        if (e instanceof RequestError && e.status === 401) return onLock(null);
        setError(e instanceof RequestError ? (e.status === 404 ? "Чек не найден" : e.message) : "Не удалось загрузить чек");
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, id]);
  const title = c ? `${c.kind === "return" ? "Возврат" : "Чек"} ${receiptNo(c.kind, c.number)}` : "Чек";
  useCrumbs([{ label: "Продажи", href: "#/sales" }, { label: "Чеки", href: "#/sales" }, { label: title }]);
  if (error) return <Banner kind="error">{error}</Banner>;
  if (!c) return <Skeleton />;
  const ret = c.kind === "return";
  const pairs = c.lines.reduce((n, l) => n + l.qty, 0);
  const cols: Column<CheckLineView>[] = [
    { key: "name", title: "Товар", wrap: true, render: (l) => l.name },
    { key: "size", title: "Размер", render: (l) => <b>{l.size_label ?? "—"}</b> },
    { key: "qty", title: "Кол-во", align: "right", render: (l) => String(l.qty) },
    { key: "price", title: "Цена", align: "right", render: (l) => formatMoney(l.price) },
    { key: "disc", title: "Скидка", align: "right", render: (l) => (l.discount > 0 ? `−${formatMoney(l.discount)}` : "—") },
    { key: "sum", title: "Сумма", align: "right", render: (l) => <b>{formatMoney(l.amount)}</b> },
  ];
  // У возврата деньги уходят покупателю — суммы оплаты с минусом, как «Итого» (замечание 368).
  const pays = c.payments.map((p) => ({ label: PAY_TEXT[p.method] ?? p.method, value: ret ? `−${formatMoney(p.amount)}` : formatMoney(p.amount) }));
  const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
  return (
    <CardScreen
      header={
        <DocHeader
          title={title}
          status={<StatusPill kind={ret ? "warn" : "ok"}>{ret ? "Возврат" : "Продажа"}</StatusPill>}
          meta={`${formatDateTime(c.at)} · магазин · ${pairs} ${plural(pairs, PAIRS)}`}
          actions={null}
        />
      }
      fields={[
        ["Продавец", c.seller ?? "—"],
        ["Кассир", c.cashier],
        ["Покупатель", "—"],
        ["Канал", "Магазин"],
        // Смена и исходный чек — ссылками (замечание 368).
        ["Смена", <a href={`#/money/shifts/${c.shift_id}`}>{`Смена № ${c.shift_number}`}</a>],
        ["Фискальный чек", c.fiscal_number ?? "—"],
        ...(ret
          ? ([
              [
                "По чеку",
                c.original_check_id && c.original_number !== null ? <a href={`#/sales/checks/${c.original_check_id}`}>{`По чеку № ${c.original_number}`}</a> : "—",
              ],
              ["Причина возврата", c.return_reason ? cap(c.return_reason) : "—"],
            ] as [string, ReactNode][])
          : []),
      ]}
    >
      <DocSection title={`Товары · ${c.lines.length}`} label="Товары">
        <DataTable caption="Товары" columns={cols} rows={c.lines} rowKey={(l) => l.id} />
      </DocSection>
      <DocTotals
        items={[
          { label: "Без скидки", value: formatMoney(c.subtotal) },
          { label: "Скидка", value: c.discount_total > 0 ? `−${formatMoney(c.discount_total)}` : formatMoney(0) },
          ...pays,
          { label: "Итого", value: ret ? `−${formatMoney(c.total)}` : formatMoney(c.total) },
        ]}
      />
      {c.returns.length > 0 && (
        <DocSection title="Возвраты по чеку" label="Возвраты по чеку">
          <DataTable
            caption="Возвраты по чеку"
            columns={[
              { key: "no", title: "Чек", render: (r) => receiptNo("return", r.number) },
              { key: "at", title: "Дата и время", render: (r) => formatDateTime(r.at) },
              { key: "sum", title: "Сумма", align: "right", render: (r) => `−${formatMoney(r.total)}` },
            ]}
            rows={c.returns}
            rowKey={(r) => r.id}
            rowLabel={(r) => `Возврат ${receiptNo("return", r.number)}`}
            onRowClick={(r) => {
              window.location.hash = `#/sales/checks/${r.id}`;
            }}
          />
        </DocSection>
      )}
    </CardScreen>
  );
}
