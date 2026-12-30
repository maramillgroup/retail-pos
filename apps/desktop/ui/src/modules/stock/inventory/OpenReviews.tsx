import { useCallback, useEffect, useRef, useState } from "react";
import { Banner, Button, ColumnsMenu, DataTable, DocSection, SectionBar, Skeleton, StatusPill, dmy, localDay, plural, type Column } from "@retail/ui-kit";
import { api, type InventoryReviewList, type InventoryReviewRow } from "../../../api/client";
import { showNotice } from "../../../app/notice";
import { ActionConfirm } from "../../../app/security";
import { tr } from "../../../i18n";
import { can, errorText, productRows, type StockEnv } from "../env";
import { useStoredView } from "../receipt/ReceiptDoc";
import { StartBlocked } from "./StartBlocked";
import { DIFF_PILL, DIFF_TEXT, ROW_FORMS, confirmation, signedMoney, signedQty, sizePair } from "./text";

/**
 * «На проверке» в проведённой инвентаризации (ADR-0052, ADR-0085, ADR-0087); у полной — проданное во время счёта (ADR-0147): расхождения этого документа, которые
 * ждут решения. Отмеченные строки подтверждает или отклоняет тот, кто проводит; товар, найденный при следующем счёте,
 * уходит отсюда сам.
 */
const regrade = (r: InventoryReviewRow) => r.kind === "regrade";

function reviewColumns(env: StockEnv): Column<InventoryReviewRow>[] {
  return [
    { key: "product", title: tr("kit.product"), flex: true, render: (r) => r.name },
    { key: "size", width: 84, title: tr("kit.size"), render: (r) => sizePair(r.size_label, r.pair_size) },
    { key: "place", width: 70, hideBelow: 700, title: tr("common.place"), render: (r) => r.place_code ?? "—" },
    { key: "book", width: 100, hideBelow: 960, title: tr("inventory.book"), render: (r) => (regrade(r) ? "—" : r.qty_book) },
    { key: "fact", width: 100, hideBelow: 950, title: tr("inventory.fact"), render: (r) => (regrade(r) ? "—" : r.qty_fact) },
    { key: "diff", width: 80, title: tr("inventory.diff"), render: (r) => <b>{regrade(r) ? `${Math.abs(r.qty_diff)} ↔ ${Math.abs(r.qty_diff)}` : signedQty(r.qty_diff)}</b> },
    ...(can(env, "stock.products.view_cost") ? [{ key: "cost", width: 150, hideBelow: 800, title: tr("writeoff.by_cost"), render: (r: InventoryReviewRow) => signedMoney(r.cost_diff) }] : []),
    { key: "kind", width: 130, hideBelow: 560, title: tr("inventory.what"), render: (r) => <StatusPill kind={DIFF_PILL[r.kind] ?? "mute"}>{DIFF_TEXT[r.kind] ?? r.kind}</StatusPill> },
    { key: "due", width: 120, phone: "named", title: tr("inventory.due"), render: (r) => (r.overdue ? <StatusPill kind="danger">{tr("inventory.overdue")}</StatusPill> : dmy(localDay(r.due_at))) },
  ];
}

export function OpenReviews({ env, docId, onDecided }: { env: StockEnv; docId: string; onDecided: () => Promise<void> }) {
  const { session } = env;
  const [data, setData] = useState<InventoryReviewList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [ask, setAsk] = useState<"confirm" | "blocked" | "reject" | null>(null);
  const envRef = useRef(env);
  envRef.current = env;
  const columns = reviewColumns(env);
  const [view, setView] = useStoredView("inventory.open_reviews", columns);

  // Сервер отдаёт строки всего магазина — здесь только строки этой инвентаризации.
  const adopt = useCallback(
    (d: InventoryReviewList) => {
      const mine = d.rows.filter((r) => r.inventory_id === docId);
      setData({ ...d, rows: mine });
      setSelected((s) => new Set(mine.filter((r) => s.has(r.id)).map((r) => r.id)));
      return mine;
    },
    [docId],
  );
  const load = useCallback(async () => {
    setError(null);
    try {
      const d = await api.inventoryReviews(session);
      return { rows: adopt(d), blocked: d.blocked };
    } catch (e) {
      const t = errorText(envRef.current, e, tr("inventory.reviews_load_failed"));
      if (t) setError(t);
      return null;
    }
  }, [session, adopt]);
  useEffect(() => {
    void load();
  }, [load]);

  /** Идёт счёт — причина до PIN-кода, а не после него (замечание 539). Счёт мог начаться, пока документ был открыт. */
  const askConfirm = async () => {
    const d = await load();
    if (d?.rows.some((r) => selected.has(r.id))) setAsk(d.blocked ? "blocked" : "confirm");
  };
  const decided = async (d: InventoryReviewList, notice: string) => {
    adopt(d);
    setAsk(null);
    showNotice(notice);
    await onDecided();
  };

  const rows = data?.rows ?? [];
  const ids = rows.filter((r) => selected.has(r.id)).map((r) => r.id);
  const chosen = `${ids.length} ${plural(ids.length, ROW_FORMS)}`;
  const hint = ids.length ? undefined : tr("inventory.choose_reviews");

  return (
    <DocSection
      title={tr("inventory.reviews")}
      label={tr("inventory.reviews")}
      tools={
        <ColumnsMenu
          columns={columns.map((c, i) => ({ key: c.key, title: c.title, locked: i === 0 }))}
          order={view.order}
          hidden={view.hidden}
          onChange={(n) => setView({ ...view, order: n.order, hidden: n.hidden })}
          onReset={() => setView(null)}
        />
      }
    >
      {error && (
        <Banner
          kind="error"
          action={
            <Button variant="text" onClick={() => void load()}>
              {tr("kit.retry")}
            </Button>
          }
        >
          {error}
        </Banner>
      )}
      {data === null ? (
        !error && (
          <div className="uk-list-skeleton">
            <Skeleton />
          </div>
        )
      ) : (
        <>
          <DataTable caption={tr("inventory.reviews")} columns={columns} rows={rows} rowKey={(r) => r.id} rowHref={productRows(env.me.permissions)} rowLabel={(r) => r.name} selected={selected} onSelect={setSelected} order={view.order} hidden={view.hidden} minWidth={520} />
          <SectionBar foot>
            <span>{ids.length ? tr("inventory.reviews_chosen", { rows: chosen }) : tr("inventory.choose_reviews")}</span>
            <span className="uk-dsbar__btns">
              <Button variant="secondary" disabled={!ids.length} title={hint} onClick={() => setAsk("reject")}>
                {tr("inventory.reject_selected")}
              </Button>
              <Button variant="primary" disabled={!ids.length} title={hint} onClick={() => void askConfirm()}>
                {tr("inventory.confirm_selected")}
              </Button>
            </span>
          </SectionBar>
        </>
      )}
      {ask === "blocked" && data?.blocked && <StartBlocked title={tr("inventory.confirm_blocked")} block={data.blocked} onClose={() => setAsk(null)} />}
      {ask === "reject" && (
        <ActionConfirm
          group="inventory"
          variant="pin"
          title={tr("inventory.reject_question")}
          text={`${chosen}. ${tr("inventory.reject_text")}`}
          okLabel={tr("inventory.reject_selected")}
          onConfirm={async (by) => decided(await api.rejectReviews(session, { ids, confirmation: confirmation(by) }), tr("inventory.rejected"))}
          onClose={() => setAsk(null)}
        />
      )}
      {ask === "confirm" && (
        <ActionConfirm
          group="inventory"
          variant="pin"
          title={tr("inventory.confirm_question")}
          text={`${chosen}. ${tr("inventory.confirm_text")}`}
          okLabel={tr("kit.confirm")}
          danger={false}
          onConfirm={async (by) => decided(await api.confirmReviews(session, { ids, confirmation: confirmation(by) }), tr("inventory.stock_fixed"))}
          onClose={() => setAsk(null)}
        />
      )}
    </DocSection>
  );
}
