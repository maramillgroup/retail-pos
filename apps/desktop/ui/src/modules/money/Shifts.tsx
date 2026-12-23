import { useEffect, useState } from "react";
import { ColumnsMenu, DataTable, FilterField, FilterPanel, FoundLine, Icon, IconButton, KpiCards, ListScreen, PickList, StatusPill, formatDateTime, formatMoney, plural, type Column, type SortState } from "@retail/ui-kit";
import { api, RequestError, type ShiftList, type ShiftRowView } from "../../api/client";
import { useLink } from "../../api/link";
import { useStoredView } from "../stock/receipt/ReceiptDoc";

const SHIFTS: [string, string, string] = ["смена", "смены", "смен"];
const MONTHS = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];
const MONTHS_IN = ["январе", "феврале", "марте", "апреле", "мае", "июне", "июле", "августе", "сентябре", "октябре", "ноябре", "декабре"];

/** Последние 12 месяцев: «2026-12» → «Декабрь 2026». */
function monthOptions(now = new Date()): [string, string][] {
  const out: [string, string][] = [];
  for (let i = 0; i < 12; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const name = MONTHS[d.getMonth()];
    out.push([`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`, `${name[0].toUpperCase()}${name.slice(1)} ${d.getFullYear()}`]);
  }
  return out;
}

const hm = (iso: string | null) => (iso ? (formatDateTime(iso).split(", ")[1] ?? "") : "");

/**
 * «Деньги › Касса» (макет Shifts; замечания 274 / 324): плашки «Сейчас», «В кассе наличными», «Смен в месяце», поиск
 * по дате и продавцу, «Фильтры» (Месяц), таблица смен; строка открывает смену (макет ShiftView). Действия с кассой —
 * в «Кассе».
 */
export function Shifts({ session, onLock }: { session: string; onLock: (reason: string | null) => void }) {
  const link = useLink();
  const months = monthOptions();
  const current = months[0][0];
  const [search, setSearch] = useState("");
  const [month, setMonth] = useState(current);
  const [draft, setDraft] = useState(current);
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<ShiftList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  // ⚙ столбцов, сортировка и выбор строк — как в «Товарах» (замечание 370).
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [sort, setSort] = useState<SortState | null>(null);
  useEffect(() => {
    let live = true;
    const t = window.setTimeout(() => {
      api
        .shifts(session, { month: month || null, q: search.trim() || null })
        .then((r) => {
          if (!live) return;
          setList(r);
          setError(null);
        })
        .catch((e: unknown) => {
          if (!live) return;
          if (e instanceof RequestError && e.status === 401) return onLock(null);
          setError(e instanceof RequestError ? e.message : "Не удалось загрузить смены");
        });
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, month, search, tick]);
  const rows = list?.rows ?? [];
  const monthName = month ? months.find(([k]) => k === month)?.[1] ?? month : "";
  const chips = month ? [{ key: "month", label: monthName, onRemove: () => setMonth("") }] : [];
  // «№ смены» — первым столбцом; пустое значение везде «—» (замечание 369).
  const columns: Column<ShiftRowView>[] = [
    { key: "no", title: "№ смены", sortValue: (s) => s.number, render: (s) => <b>{`№ ${s.number}`}</b> },
    { key: "date", title: "Дата", sortValue: (s) => s.opened_at, render: (s) => formatDateTime(s.opened_at).split(",")[0].slice(0, 5) },
    { key: "open", title: "Открыта", render: (s) => hm(s.opened_at) },
    { key: "close", title: "Закрыта", render: (s) => (s.closed_at ? hm(s.closed_at) : <StatusPill kind="ok">открыта</StatusPill>) },
    { key: "staff", title: "Продавцы", wrap: true, render: (s) => s.staff.join(", ") || "—" },
    { key: "rev", title: "Выручка", align: "right", sortValue: (s) => s.revenue, render: (s) => formatMoney(s.revenue) },
    { key: "cash", title: "Наличные", align: "right", sortValue: (s) => s.cash, render: (s) => formatMoney(s.cash) },
    { key: "z", title: "Z-отчёт", align: "right", render: (s) => (s.z_sum === null ? "—" : formatMoney(s.z_sum)) },
    {
      key: "diff",
      title: "Расхождение",
      render: (s) =>
        s.cash_diff === null || s.cash_diff === 0 ? (
          "—"
        ) : (
          <StatusPill kind="warn">{`${s.cash_diff > 0 ? "+" : "−"}${formatMoney(Math.abs(s.cash_diff))}`}</StatusPill>
        ),
    },
  ];
  const [view, saveView] = useStoredView("money.shifts", columns);
  const chosen = rows.filter((r) => selected.has(r.id));
  const now = list?.current;
  const mIdx = Number(month.slice(5, 7)) - 1;
  return (
    <ListScreen
      offline={link.offline}
      lead="Кассовые смены: открытие и закрытие, Z-отчёт, внесение и изъятие наличных, расхождения. Действия с кассой выполняются в «Кассе»"
      notice={
        list && (
          <KpiCards
            label="Касса сейчас"
            items={[
              {
                label: "Сейчас",
                value: now ? "Смена открыта" : "Смена закрыта",
                sub: now ? `с ${hm(now.opened_at)}${now.staff.length ? ` · ${now.staff.join(", ")}` : ""}` : "откроется в «Кассе»",
              },
              { label: "В кассе наличными", value: list.cash_now === null ? "—" : formatMoney(list.cash_now), sub: "по данным программы" },
              { label: month && mIdx >= 0 ? `Смен в ${MONTHS_IN[mIdx]}` : "Смен всего", value: String(list.month_count), sub: `${list.month_diff} с расхождением` },
            ]}
          />
        )
      }
      toolbar={{
        search,
        onSearch: setSearch,
        placeholder: "Поиск смены: дата или продавец",
        filterCount: chips.length,
        filtersOpen: open,
        onToggleFilters: () => {
          if (!open) setDraft(month);
          setOpen(!open);
        },
        columns: (
          <ColumnsMenu
            columns={view.order
              .map((k) => columns.find((c) => c.key === k))
              .filter((c): c is Column<ShiftRowView> => Boolean(c))
              .map((c) => ({ key: c.key, title: c.title, locked: c.key === "no" }))}
            order={view.order}
            hidden={view.hidden}
            onChange={(n) => saveView({ order: n.order, hidden: n.hidden, perPage: view.perPage })}
            onReset={() => saveView(null)}
          />
        ),
      }}
      filters={
        open && (
          <FilterPanel
            columns={3}
            onReset={() => setDraft(current)}
            canReset={draft !== current}
            onShow={() => {
              setMonth(draft);
              setOpen(false);
            }}
            onClose={() => setOpen(false)}
            showLabel="Показать"
          >
            <FilterField label="Месяц">{(id) => <PickList id={id} label="Месяц" value={draft} options={[["", "Все месяцы"], ...months]} onChange={setDraft} />}</FilterField>
          </FilterPanel>
        )
      }
      chips={chips}
      found={
        list && (
          <FoundLine
            filtered
            count={`${rows.length} ${plural(rows.length, SHIFTS)}`}
            rest={[`выручка ${formatMoney(list.revenue)}`]}
            selected={chosen.length ? [String(chosen.length), `выручка ${formatMoney(chosen.reduce((n, r) => n + r.revenue, 0))}`] : null}
            actions={
              <IconButton label="Снять выбор" onClick={() => setSelected(new Set())}>
                <Icon name="close" size={16} strokeWidth={2} />
              </IconButton>
            }
          />
        )
      }
      error={error}
      onRetry={() => setTick((x) => x + 1)}
      loading={list === null}
      loadingLabel="Загрузка смен"
      empty={rows.length === 0}
      filtered={Boolean(search.trim()) || chips.length > 0}
      emptyText="Смен пока нет — смена открывается в «Кассе»"
      onClear={() => {
        setSearch("");
        setMonth("");
      }}
    >
      <DataTable
        caption="Смены"
        columns={columns}
        rows={rows}
        rowKey={(s) => s.id}
        rowLabel={(s) => `Смена № ${s.number}`}
        order={view.order}
        hidden={view.hidden}
        sort={sort}
        onSortChange={setSort}
        selected={selected}
        onSelect={setSelected}
        onRowClick={(s) => {
          window.location.hash = `#/money/shifts/${s.id}`;
        }}
      />
    </ListScreen>
  );
}
