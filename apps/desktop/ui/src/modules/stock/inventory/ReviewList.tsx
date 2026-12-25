import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, DataTable, FoundLine, ListScreen, Pager, StatusPill, dmy, fold, localDay, plural, sortRows, todayIso } from "@retail/ui-kit";
import { api, type InventoryReviewList, type InventoryReviewRow } from "../../../api/client";
import { useLink } from "../../../api/link";
import { useListColumns, type ListColumn } from "../../../app/listColumns";
import { useListState } from "../../../app/listState";
import { showNotice } from "../../../app/notice";
import { tr } from "../../../i18n";
import { PrintExport, listForm } from "../../print/PrintExport";
import { can, errorText, type StockEnv } from "../env";
import { docNo, stockHref } from "../kinds";
import { DIFF_PILL, DIFF_TEXT, ROW_FORMS, confirmation, goodsName, signedMoney, signedQty, sizePair } from "./text";
import { StartBlocked } from "./StartBlocked";
import { ActionConfirm } from "../../../app/security";

/**
 * «На проверке» (макет Inventory, ADR-0052): расхождения частичных инвентаризаций, которые ждут решения. Отмеченные
 * строки подтверждает тот, кто проводит инвентаризацию; товар, найденный при следующем счёте, уходит отсюда сам.
 */
const LIST = "inventory.reviews";

const regrade = (r: InventoryReviewRow) => r.kind === "regrade";

export function ReviewList({ env, onCount }: { env: StockEnv; onCount: (n: number) => void }) {
  const { session } = env;
  const { search, setSearch, sort, setSort } = useListState<Record<string, never>>(LIST, () => ({}));
  const [data, setData] = useState<InventoryReviewList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(0);
  const [share, setShare] = useState(false);
  const [confirm, setConfirm] = useState<"confirm" | "blocked" | "reject" | null>(null);
  const link = useLink();
  const envRef = useRef(env);
  envRef.current = env;
  const seeCost = can(env, "stock.products.view_cost");

  const adopt = useCallback(
    (d: InventoryReviewList) => {
      setData(d);
      setSelected((s) => new Set(d.rows.filter((r) => s.has(r.id)).map((r) => r.id)));
      setPage(0);
      onCount(d.count);
    },
    [onCount],
  );
  const load = useCallback(async () => {
    setError(null);
    try {
      const d = await api.inventoryReviews(session);
      adopt(d);
      return d;
    } catch (e) {
      const t = errorText(envRef.current, e, tr("inventory.reviews_load_failed"));
      if (t) setError(t);
      return null;
    }
  }, [session, adopt]);
  /** Идёт счёт — причина до PIN-кода, а не после него (замечание 539). Счёт мог начаться, пока список был открыт. */
  const askConfirm = async () => {
    const d = await load();
    if (d?.rows.some((r) => selected.has(r.id))) setConfirm(d.blocked ? "blocked" : "confirm");
  };
  useEffect(() => {
    void load();
  }, [load]);

  const known: ListColumn<InventoryReviewRow>[] = useMemo(
    () => [
      { key: "product", title: tr("kit.product"), wrap: true, minWidth: 160, sortValue: (r) => r.name, text: (r) => tr("common.price_article", { salePrice: r.name, article: r.article }), render: (r) => r.name },
      { key: "size", title: tr("kit.size"), text: (r) => sizePair(r.size_label, r.pair_size) },
      { key: "place", hideBelow: 700, title: tr("common.place"), sortValue: (r) => r.place_code ?? "", text: (r) => r.place_code ?? "—" },
      { key: "book", hideBelow: 960, title: tr("inventory.book"), text: (r) => (regrade(r) ? "—" : String(r.qty_book)) },
      { key: "fact", hideBelow: 950, title: tr("inventory.fact"), text: (r) => (regrade(r) ? "—" : String(r.qty_fact)) },
      {
        key: "diff",
        title: tr("inventory.diff"),
        sortValue: (r) => r.qty_diff,
        text: (r) => (regrade(r) ? `${Math.abs(r.qty_diff)} ↔ ${Math.abs(r.qty_diff)}` : signedQty(r.qty_diff)),
      },
      ...(seeCost ? [{ key: "cost", hideBelow: 800, title: tr("writeoff.by_cost"), sortValue: (r: InventoryReviewRow) => r.cost_diff ?? 0, text: (r: InventoryReviewRow) => signedMoney(r.cost_diff) }] : []),
      { key: "kind", hideBelow: 560, title: tr("inventory.what"), sortValue: (r) => r.kind, text: (r) => DIFF_TEXT[r.kind] ?? r.kind, render: (r) => <StatusPill kind={DIFF_PILL[r.kind] ?? "mute"}>{DIFF_TEXT[r.kind] ?? r.kind}</StatusPill> },
      {
        key: "due",
        title: tr("inventory.due"),
        sortValue: (r) => r.due_at,
        text: (r) => (r.overdue ? tr("inventory.overdue") : dmy(localDay(r.due_at))),
        render: (r) => (r.overdue ? <StatusPill kind="danger">{tr("inventory.overdue")}</StatusPill> : dmy(localDay(r.due_at))),
      },
      { key: "inventory", off: true, title: tr("common.inventory"), sortValue: (r) => r.inventory_number, text: (r) => docNo(r.inventory_number) },
      { key: "who", off: true, title: tr("inventory.counted_by"), sortValue: (r) => r.counted_by, text: (r) => r.counted_by || "—" },
    ],
    [seeCost],
  );
  const { columns, view, saveView, menu, sheet } = useListColumns(LIST, known, () => setPage(0));

  const all = data?.rows ?? [];
  const words = fold(search).split(/\s+/).filter(Boolean);
  const found = all.filter((r) => {
    const t = fold([r.name, r.article, r.size_label, r.pair_size, r.place_code].filter(Boolean).join(" "));
    return words.every((w) => t.includes(w));
  });
  const rows = sortRows(found, columns, sort);
  const pageRows = rows.slice(page * view.perPage, (page + 1) * view.perPage);
  const chosen = rows.filter((r) => selected.has(r.id));
  const overdue = found.filter((r) => r.overdue).length;
  const count = (n: number) => `${n} ${plural(n, ROW_FORMS)}`;
  const sheetRows = chosen.length ? chosen : rows;
  const tableTop = useRef<HTMLDivElement>(null);

  return (
    <ListScreen
      offline={link.offline}
      toolbar={{
        search,
        onSearch: (v) => {
          setSearch(v);
          setPage(0);
        },
        placeholder: tr("inventory.review_search"),
        columns: menu,
        onShare: () => setShare(true),
        shareCount: chosen.length || undefined,
      }}
      found={
        data && (
          <FoundLine
            filtered={words.length > 0}
            count={count(found.length)}
            rest={overdue ? [tr("inventory.overdue_count", { n: overdue })] : []}
            selected={chosen.length ? [String(chosen.length)] : null}
            // Видны и до выбора строк: понятно, что с ними делать (замечание 542).
            tools={
              all.length > 0 && (
                <>
                  <Button variant="secondary" disabled={chosen.length === 0} title={chosen.length ? undefined : tr("inventory.choose_reviews")} onClick={() => setConfirm("reject")}>
                    {tr("inventory.reject_selected")}
                  </Button>
                  <Button variant="primary" disabled={chosen.length === 0} title={chosen.length ? undefined : tr("inventory.choose_reviews")} onClick={() => void askConfirm()}>
                    {tr("inventory.confirm_selected")}
                  </Button>
                </>
              )
            }
          />
        )
      }
      error={error}
      onRetry={() => void load()}
      loading={data === null}
      loadingLabel={tr("inventory.reviews_loading")}
      empty={rows.length === 0}
      filtered={all.length > 0}
      emptyText={tr("inventory.reviews_empty")}
      onClear={() => setSearch("")}
      after={
        <>
          {confirm === "blocked" && data?.blocked && <StartBlocked title={tr("inventory.confirm_blocked")} block={data.blocked} onClose={() => setConfirm(null)} />}
          {confirm === "reject" && (
            <ActionConfirm group="inventory"
              variant="pin"
              title={tr("inventory.reject_question")}
              text={`${count(chosen.length)}. ${tr("inventory.reject_text")}`}
              okLabel={tr("inventory.reject_selected")}
              onConfirm={async (by) => {
                adopt(await api.rejectReviews(session, { ids: chosen.map((r) => r.id), confirmation: confirmation(by) }));
                setConfirm(null);
                showNotice(tr("inventory.rejected"));
              }}
              onClose={() => setConfirm(null)}
            />
          )}
          {confirm === "confirm" && (
            <ActionConfirm group="inventory"
              variant="pin"
              title={tr("inventory.confirm_question")}
              text={`${count(chosen.length)}. ${tr("inventory.confirm_text")}`}
              okLabel={tr("kit.confirm")}
              danger={false}
              onConfirm={async (by) => {
                adopt(await api.confirmReviews(session, { ids: chosen.map((r) => r.id), confirmation: confirmation(by) }));
                setConfirm(null);
                showNotice(tr("inventory.stock_fixed"));
              }}
              onClose={() => setConfirm(null)}
            />
          )}
          {share && (
            <PrintExport
              session={session}
              storeName={env.me.store_name}
              title={tr("inventory.reviews")}
              subtitle={count(sheetRows.length)}
              forms={[
                listForm({
                  title: tr("inventory.reviews"),
                  subtitle: count(sheetRows.length),
                  selected: chosen.length > 0,
                  table: sheet(sheetRows),
                  fileName: tr("inventory.reviews_file", { date: dmy(todayIso()) }),
                }),
              ]}
              onError={setError}
              onClose={() => setShare(false)}
            />
          )}
        </>
      }
    >
      <div ref={tableTop}>
        <DataTable
          caption={tr("inventory.reviews")}
          sort={sort}
          onSortChange={setSort}
          columns={columns}
          rows={pageRows}
          rowKey={(r) => r.id}
          rowHref={(r) => stockHref("inventory", r.inventory_id)}
          rowLabel={(r) => `${goodsName(r)}, ${DIFF_TEXT[r.kind] ?? r.kind}`}
          selected={selected}
          onSelect={(s) => setSelected(new Set([...[...selected].filter((id) => !pageRows.some((r) => r.id === id)), ...s]))}
          order={view.order}
          onReorder={(order) => saveView({ ...view, order })}
          hidden={view.hidden}
          minWidth={520}
          footer={
            <Pager
              page={page}
              pageSize={view.perPage}
              total={rows.length}
              unit={plural(rows.length, ROW_FORMS)}
              onPage={(p) => {
                setPage(p);
                tableTop.current?.scrollIntoView({ block: "start" });
              }}
            />
          }
        />
      </div>
    </ListScreen>
  );
}
