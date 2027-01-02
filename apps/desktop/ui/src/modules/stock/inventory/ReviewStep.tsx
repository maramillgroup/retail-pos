import { useState, type ReactNode } from "react";
import { Banner, Button, ColumnsMenu, DataTable, DocSection, Pill, SectionBar, StatusPill, StepFoot, usePhone, type Column, type MoreItem } from "@retail/ui-kit";
import type { InventoryDiff, InventoryReview, InventoryView } from "../../../api/client";
import { tr } from "../../../i18n";
import { can, productRows, type StockEnv } from "../env";
import { useStoredView } from "../receipt/ReceiptDoc";
import type { RunStep } from "./CountStep";
import { ReviewPhone } from "./ReviewPhone";
import { DIFF_PILL, DIFF_TEXT, diffKey, diffText, goodsName, signedMoney, signedQty } from "./text";

const KINDS = ["shortage", "surplus", "regrade"];

/**
 * Столбцы расхождений — одни для сверки и отчёта (макеты InventoryDoc, InventoryReport); у проведённой «Числилось»,
 * «Сумма» и «Итог» вместо «Числится», «По себестоимости» и «Что это».
 */
export function diffColumns(env: StockEnv, posted: boolean, what?: (r: InventoryDiff) => ReactNode): Column<InventoryDiff>[] {
  const pill = (r: InventoryDiff) => <StatusPill kind={r.rejected ? "mute" : (DIFF_PILL[r.kind] ?? "mute")}>{diffText(r)}</StatusPill>;
  return [
    { key: "product", title: tr("kit.product"), flex: true, render: (r) => r.name },
    { key: "size", width: 64, title: tr("kit.size"), render: (r) => r.size_label ?? "—" },
    { key: "place", width: 70, hideBelow: 5, title: tr("common.place"), render: (r) => r.place_code ?? "—" },
    { key: "book", width: 100, hideBelow: 7, title: tr(posted ? "inventory.book_was" : "inventory.book"), render: (r) => r.qty_book },
    { key: "fact", width: 100, hideBelow: 6, title: tr("inventory.fact"), render: (r) => r.qty_fact },
    { key: "diff", width: 80, title: tr("inventory.diff"), render: (r) => <b>{signedQty(r.qty_diff)}</b> },
    ...(can(env, "stock.products.view_cost") ? [{ key: "cost", width: 150, hideBelow: 8, title: tr(posted ? "inventory.sum" : "writeoff.by_cost"), render: (r: InventoryDiff) => signedMoney(r.cost_diff) }] : []),
    { key: "kind", width: 176, wrap: true, clamp: false, title: tr(posted ? "inventory.result" : "inventory.what"), render: (r) => (what ? what(r) : pill(r)) },
  ];
}

/** «Сверка» (макет InventoryDoc): расхождения, перемещения и «посчитайте основное место»; проведение — отсюда же. */
export function ReviewStep({ env, doc, review, tools, onShare, run, onRecount, onPost }: { tools: MoreItem[]; /** Телефон: «Поделиться» отмеченными расхождениями. */ onShare: (diffs: string[]) => void; env: StockEnv; doc: InventoryView; review: InventoryReview; run: RunStep; onRecount: (body: { skus: string[]; places: string[] }, say?: string) => void; onPost: () => void }) {
  const phone = usePhone();
  const [filter, setFilter] = useState("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const { rows, moved, suggest } = review;
  const chosen = rows.filter((r) => selected.has(diffKey(r)));
  const sold = rows.filter((r) => r.sold);
  const shown = rows.filter((r) => filter === "all" || (filter === "sold" ? r.sold : r.kind === filter));

  const hint = (r: InventoryDiff) => {
    const size = r.size_label ?? "—";
    if (r.sold) return tr("inventory.sold_during");
    if (r.kind === "regrade") return r.qty_diff < 0 ? tr("inventory.hint_box", { size, pair: r.pair_size ?? "—" }) : tr("inventory.hint_above");
    return r.regrade_off ? tr("inventory.hint_off", { pair: r.pair_size ?? "—" }) : null;
  };
  // Зачёт снимают и возвращают в строке, где размера не хватает.
  const toggle = (r: InventoryDiff) => {
    const { pair_sku_id: pair } = r;
    if (!pair || r.qty_diff >= 0 || (r.kind !== "regrade" && !r.regrade_off)) return null;
    const off = r.kind === "regrade";
    return (
      <Button variant="text" onClick={() => void run("regrade", { sku_from: r.sku_id, sku_to: pair, off }, tr(off ? "inventory.note_regrade_off" : "inventory.note_regrade_on"))}>
        {tr(off ? "inventory.regrade_remove" : "inventory.regrade_return")}
      </Button>
    );
  };
  const columns = diffColumns(env, false, (r) => {
    const h = hint(r);
    return (
      <>
        <StatusPill kind={DIFF_PILL[r.kind] ?? "mute"}>{DIFF_TEXT[r.kind] ?? r.kind}</StatusPill>
        {h && <span className="uk-inv-hint">{h}</span>}
        {toggle(r)}
      </>
    );
  });
  const [view, setView] = useStoredView("inventory.review", columns);
  if (phone) return <ReviewPhone env={env} doc={doc} review={review} tools={tools} onShare={onShare} run={run} hint={hint} onRecount={onRecount} onPost={onPost} />;
  const mainPlaces = [...new Map(suggest.flatMap((s) => (s.from_id && s.from ? [[s.from_id, s.from] as const] : []))).entries()];

  return (
    <>
      {sold.length > 0 && (
        <Banner
          kind="info"
          action={
            <Button variant="text" onClick={() => onRecount({ skus: [...new Set(sold.map((r) => r.sku_id))], places: [] }, tr("inventory.note_recount"))}>
              {tr("inventory.recount_sold")}
            </Button>
          }
        >
          <strong>{tr("inventory.sold_strong", { n: sold.length })}</strong> {tr(doc.kind === "full" ? "inventory.sold_text" : "inventory.sold_text_partial")}
        </Banner>
      )}
      <DocSection
        title={tr("inventory.diffs_count", { n: rows.length })}
        label={tr("inventory.diffs")}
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
        {rows.length === 0 ? (
          <div className="uk-ds__empty">{tr("inventory.all_matches")}</div>
        ) : (
          <>
            <SectionBar>
              <Pill selected={filter === "all"} onClick={() => setFilter("all")}>
                {tr("kit.all")} · {rows.length}
              </Pill>
              {KINDS.map((k) => (
                <Pill key={k} selected={filter === k} onClick={() => setFilter(k)}>
                  {k === "surplus" ? tr("inventory.surplus") : DIFF_TEXT[k]} · {rows.filter((r) => r.kind === k).length}
                </Pill>
              ))}
              {sold.length > 0 && (
                <Pill selected={filter === "sold"} onClick={() => setFilter("sold")}>
                  {tr("inventory.sold_during")} · {sold.length}
                </Pill>
              )}
            </SectionBar>
            {shown.length === 0 ? (
              <div className="uk-ds__empty">{tr("kit.nothing_found")}</div>
            ) : (
              <DataTable
                caption={tr("inventory.diffs")}
                columns={columns}
                rows={shown}
                rowKey={diffKey}
                rowHref={productRows(env.me.permissions)}
                rowLabel={goodsName}
                selected={selected}
                onSelect={(s) => setSelected(new Set([...[...selected].filter((k) => !shown.some((r) => diffKey(r) === k)), ...s]))}
                order={view.order}
                hidden={view.hidden}
                minWidth={520}
              />
            )}
          </>
        )}
      </DocSection>
      {mainPlaces.length > 0 && (
        <DocSection title={tr("inventory.suggest_title")} label={tr("inventory.suggest_title")}>
          <ul className="uk-inv-list">
            {suggest.map((s) => (
              <li key={s.sku_id}>{tr("inventory.suggest_line", { goods: goodsName(s), from: s.from ?? "—", to: s.to })}</li>
            ))}
          </ul>
          <SectionBar foot>
            <span>{tr("inventory.suggest_note")}</span>
            <span className="uk-dsbar__btns">
              {mainPlaces.map(([id, code]) => (
                <Button key={id} variant="secondary" onClick={() => onRecount({ skus: [], places: [id] }, tr("inventory.note_scan_place", { place: code }))}>
                  {tr("inventory.count_place", { place: code })}
                </Button>
              ))}
            </span>
          </SectionBar>
        </DocSection>
      )}
      {moved.length > 0 && (
        <DocSection title={tr("inventory.moved_title", { n: moved.length })} label={tr("inventory.moved")}>
          <ul className="uk-inv-list">
            {moved.map((m) => (
              <li key={m.sku_id}>{m.from ? tr("inventory.moved_line", { goods: goodsName(m), from: m.from, to: m.to }) : tr("inventory.moved_new", { goods: goodsName(m), to: m.to })}</li>
            ))}
          </ul>
          <SectionBar foot>
            <span>{tr("inventory.moved_note")}</span>
          </SectionBar>
        </DocSection>
      )}
      <StepFoot>
        <span className="uk-stepfoot__note">{doc.kind === "full" ? tr("inventory.post_note_full") : rows.length ? tr("inventory.post_note_partial") : tr("inventory.post_note_places")}</span>
        <Button
          variant="secondary"
          disabled={chosen.length === 0}
          title={chosen.length === 0 ? tr("inventory.choose_rows") : undefined}
          onClick={() => onRecount({ skus: [...new Set(chosen.map((r) => r.sku_id))], places: [] }, tr("inventory.note_recount"))}
        >
          {tr("inventory.recount_selected")}
        </Button>
        <Button variant="primary" onClick={onPost}>
          {tr("inventory.post")}
        </Button>
      </StepFoot>
    </>
  );
}
