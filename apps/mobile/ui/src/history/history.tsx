import { ChangeTable, ItemTable, RecordLinks, dmy, formatDateTime, localDay, todayIso, type IconName } from "@retail/ui-kit";
import { api, type HistoryCard, type HistoryList, type HistoryRow } from "@desktop/api/client";
import { HISTORY_FORMS, NO_HISTORY_FILTERS, amountText, confirmText, deviceFacts, historyFilters, historyQuery, itemLines, itemsMore, linkHref, operationFacts, personFacts, relatedSub, userText, type HistoryFilters, type HistoryPart } from "@desktop/modules/history/model";
import { useEnv, useLoad } from "../app/env";
import { go, goBack } from "../app/nav";
import type { CardProps } from "../cards/CardScreen";
import { tr } from "../i18n";
import type { ListDef } from "../lists/ListScreen";
import { Bar } from "../ui/Bar";
import { Block, Facts, Failed, Header, Loading } from "../ui/parts";

/** «История» раздела на телефоне (ADR-0135): тот же отбор и та же карточка, что на компьютере. */

const PORTION = 100;
const MAX = 1000;

const ICONS: Record<string, IconName> = {
  checks: "sales",
  promos: "percent",
  customers: "user",
  orders: "sales",
  products: "stock",
  receipts: "doc",
  writeoffs: "doc",
  inventory: "doc",
  revalue: "tag",
  places: "stock",
  suppliers: "user",
  cash: "pos",
  expenses: "money",
  profit: "money",
  employees: "staff",
  pay: "staff",
  security: "lock",
  notify: "bell",
  print: "print",
  assistant: "assistant",
};

export const dayTitle = (iso: string) => {
  const day = localDay(iso);
  const before = new Date();
  before.setDate(before.getDate() - 1);
  const name = day === todayIso() ? tr("history.today") : day === localDay(before.toISOString()) ? tr("history.yesterday") : "";
  return [name, dmy(day)].filter(Boolean).join(", ");
};

export function history(part: HistoryPart): ListDef<HistoryList, HistoryRow, HistoryFilters> {
  // Сколько строк уже пролистали: «Назад» из карточки загружает столько же и возвращает к своей строке.
  let left = { of: "", rows: 0 };
  const key = (f: HistoryFilters, q: string) => JSON.stringify([f, q]);
  return {
    key: `history.${part}`,
    icon: "doc",
    empty: tr("history.empty"),
    load: (env, f, q) => api.operations(env.session, part, { ...historyQuery(f, q), limit: left.of === key(f, q) ? Math.min(Math.max(left.rows, PORTION), MAX) : PORTION }),
    more: async (env, f, q, data) => {
      const next = await api.operations(env.session, part, { ...historyQuery(f, q), limit: PORTION, offset: data.rows.length });
      const seen = new Set(data.rows.map((r) => r.id));
      const rows = [...data.rows, ...next.rows.filter((r) => !seen.has(r.id))];
      left = { of: key(f, q), rows: rows.length };
      // Порция пуста — больше записей нет, даже если общее число успело измениться.
      return { ...next, rows, total: next.rows.length ? next.total : rows.length };
    },
    total: (d) => d.total,
    rows: (d) => d.rows,
    id: (r) => r.id,
    group: (r) => dayTitle(r.at),
    name: tr("history.op"),
    view: (r) => ({ title: r.title, value: amountText(r.amount) || undefined, icon: ICONS[r.section_code] ?? "settings", iconTone: r.important ? "warn" : undefined }),
    fields: [
      { key: "at", label: tr("history.time"), text: (r) => formatDateTime(r.at).split(", ")[1], long: (r) => formatDateTime(r.at) },
      { key: "user", label: tr("common.employee"), text: userText },
      { key: "note", label: tr("history.content"), text: (r) => r.note },
      { key: "sum", label: tr("kit.sum"), at: "value" },
      { key: "op", label: tr("history.op_type"), off: true, text: (r) => r.op },
      { key: "section", label: tr("history.section"), off: true, text: (r) => r.section },
      { key: "confirm", label: tr("history.confirm"), off: true, text: confirmText },
      { key: "device", label: tr("history.device"), off: true, text: (r) => r.device },
    ],
    href: (r) => `#/${part}/history/${r.id}`,
    top: (d) => (d.partial ? <p className="m-note">{tr("history.partial")}</p> : null),
    filter: {
      none: NO_HISTORY_FILTERS,
      forms: HISTORY_FORMS,
      fields: (d) => historyFilters(d?.options ?? null),
      count: async (env, f, q) => (await api.operations(env.session, part, { ...historyQuery(f, q), limit: 1 })).total,
    },
  };
}

/** Карточка операции: блоками, без вкладок, — так всё видно сразу. */
export function Operation({ id, parent }: CardProps) {
  const env = useEnv();
  const part = parent.split("/")[1] ?? "";
  const { data: c, error, reload } = useLoad(`${part}/${id}`, () => api.operation(env.session, part, id));
  const back = () => goBack(parent);
  if (!c)
    return (
      <>
        <Header title="" onBack={back} />
        {error ? <Failed text={error} onRetry={reload} /> : <Loading />}
      </>
    );
  return (
    <>
      <Header title={c.row.title} sub={formatDateTime(c.row.at)} onBack={back} />
      <div className="m-scroll">
        <Parts c={c} parent={parent} />
      </div>
      <OpenBar href={linkHref(c.link)} />
    </>
  );
}

const OpenBar = ({ href }: { href: string | null }) => (href ? <Bar items={[{ icon: "file", label: tr("history.open"), onClick: () => go(href) }]} /> : null);

const Parts = ({ c, parent }: { c: HistoryCard; parent: string }) => (
  <>
    <Block title={tr("history.op")}>
      <Facts items={operationFacts(c)} />
    </Block>
    {c.facts.length > 0 && (
      <Block title={tr("history.content")}>
        <Facts items={c.facts} />
      </Block>
    )}
    {c.items.length > 0 && (
      <Block title={tr("history.items")}>
        <ItemTable rows={itemLines(c)} more={itemsMore(c)} />
      </Block>
    )}
    <Block title={tr("history.changes")}>
      <ChangeTable rows={c.changes} none={c.no_changes} />
    </Block>
    <Block title={tr("history.who")}>
      <Facts items={personFacts(c)} />
    </Block>
    <Block title={tr("history.where")}>
      <Facts items={deviceFacts(c)} />
    </Block>
    {c.related.length > 0 && (
      <Block title={tr("history.other", { object: c.object ?? "" })}>
        <RecordLinks rows={c.related.map((r) => ({ key: r.id, title: r.title, sub: relatedSub(r), onOpen: () => go(`${parent}/${r.id}`) }))} />
      </Block>
    )}
  </>
);
