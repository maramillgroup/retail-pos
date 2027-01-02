import { useState, type ReactNode } from "react";
import { ActionRow, FormPanel, PickAll, PickHead, usePhone, useRowPick, type MoreItem } from "@retail/ui-kit";
import type { InventoryDiff, InventoryReview, InventoryView } from "../../../api/client";
import { tr } from "../../../i18n";
import { can, type StockEnv } from "../env";
import { usePickTitle } from "./CountPhone";
import type { RunStep } from "./CountStep";
import { DIFF_PILL, DIFF_TEXT, STATUS_TEXT, diffKey, goodsName, signedMoney, signedQty } from "./text";

const KINDS = ["shortage", "surplus", "regrade"];
const kindName = (k: string) => (k === "surplus" ? tr("inventory.surplus") : (DIFF_TEXT[k] ?? k));

/** «Сверка» на телефоне (ADR-0149): отбор, строки расхождений, у каждой — своя страница; «Провести» — кнопкой внизу. */
export function ReviewPhone({ env, doc, review, tools, onShare, run, hint, onRecount, onPost }: { env: StockEnv; doc: InventoryView; review: InventoryReview; tools: MoreItem[]; onShare: (diffs: string[]) => void; run: RunStep; hint: (r: InventoryDiff) => string | null; onRecount: (body: { skus: string[]; places: string[] }, say?: string) => void; onPost: () => void }) {
  const phone = usePhone();
  const [filter, setFilter] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const { rows, moved, suggest } = review;
  const sold = rows.filter((r) => r.sold);
  const shown = rows.filter((r) => !filter || (filter === "sold" ? r.sold : r.kind === filter));
  const pick = useRowPick(shown.map(diffKey));
  usePickTitle(pick.on, [STATUS_TEXT[doc.status], tr(doc.kind === "full" ? "inventory.full" : "inventory.partial").toLowerCase()].join(" · "), pick.stop);
  if (!phone) return null;
  const { Bar, Choice, Goods } = phone;
  const again = (list: InventoryDiff[]) => {
    pick.stop();
    onRecount({ skus: [...new Set(list.map((r) => r.sku_id))], places: [] }, tr("inventory.note_recount"));
  };
  const row = rows.find((r) => diffKey(r) === open);
  const main = [...new Map(suggest.flatMap((s) => (s.from_id && s.from ? [[s.from_id, s.from] as const] : []))).entries()];
  const action = (icon: "undo" | "barcode" | "check", text: string, onClick: () => void) => (
    <ActionRow key={text} icon={icon} onClick={onClick}>
      {text}
    </ActionRow>
  );
  const options: [string, string][] = [...KINDS.map((k): [string, string] => [k, `${kindName(k)} · ${rows.filter((r) => r.kind === k).length}`]), ...(sold.length ? [["sold", `${tr("inventory.sold_during")} · ${sold.length}`] as [string, string]] : [])];
  return (
    <>
      {sold.length > 0 && (
        <div className="uk-inv-part">
          <p>{tr("inventory.sold_strong", { n: sold.length })}</p>
          <p className="uk-text-soft">{tr(doc.kind === "full" ? "inventory.sold_text" : "inventory.sold_text_partial")}</p>
          {action("undo", tr("inventory.recount_sold"), () => onRecount({ skus: [...new Set(sold.map((r) => r.sku_id))], places: [] }, tr("inventory.note_recount")))}
        </div>
      )}
      {rows.length === 0 ? (
        <p className="uk-gp__none">{tr("inventory.all_matches")}</p>
      ) : (
        <>
          <Choice label={tr("inventory.show")} value={filter} options={options} empty={tr("inventory.show_all", { n: rows.length })} onChange={setFilter} />
          {pick.on ? <PickAll on={pick.all} label={tr(pick.all ? "stock.pick_none" : "stock.pick_all")} count={String(shown.length)} onClick={pick.toggleAll} /> : <PickHead text={tr("inventory.diffs_n", { n: shown.length })} onPick={() => pick.start()} />}
          <Goods
            label={tr("inventory.diffs")}
            rows={shown.map((r) => {
              const key = diffKey(r);
              return {
                key,
                title: goodsName(r),
                sub: [tr("inventory.was_is", { book: r.qty_book, fact: r.qty_fact }), r.place_code && tr("inventory.place_lower", { place: r.place_code })].filter(Boolean).join(" · "),
                value: signedQty(r.qty_diff),
                photo: null,
                tag: r.sold ? tr("inventory.sold_short") : (DIFF_TEXT[r.kind] ?? r.kind),
                tone: r.sold ? "info" : (DIFF_PILL[r.kind] ?? "mute"),
                picked: pick.on ? pick.has(key) : undefined,
                left: [{ key: "pick", label: tr("kit.choose_rows"), icon: "readAll", tone: "main", run: () => pick.start(key) }],
                right: [{ key: "again", label: tr("inventory.recount_sold"), icon: "undo", tone: "bad", run: () => again([r]) }],
                onHold: () => pick.start(key),
                onClick: () => (pick.on ? pick.toggle(key) : setOpen(key)),
              };
            })}
          />
        </>
      )}
      {main.length > 0 && (
        <div className="uk-inv-part">
          <p>{tr("inventory.suggest_title")}</p>
          {suggest.map((s) => (
            <p key={s.sku_id} className="uk-text-soft">
              {tr("inventory.suggest_line", { goods: goodsName(s), from: s.from ?? "—", to: s.to })}
            </p>
          ))}
          <p className="uk-text-soft">{tr("inventory.suggest_note")}</p>
          {main.map(([id, code]) => action("barcode", tr("inventory.count_place", { place: code }), () => onRecount({ skus: [], places: [id] }, tr("inventory.note_scan_place", { place: code }))))}
        </div>
      )}
      {moved.length > 0 && (
        <div className="uk-inv-part">
          <p>{tr("inventory.moved_title", { n: moved.length })}</p>
          {moved.map((m) => (
            <p key={m.sku_id} className="uk-text-soft">
              {m.from ? tr("inventory.moved_line", { goods: goodsName(m), from: m.from, to: m.to }) : tr("inventory.moved_new", { goods: goodsName(m), to: m.to })}
            </p>
          ))}
          <p className="uk-text-soft">{tr("inventory.moved_note")}</p>
        </div>
      )}
      <p className="uk-inv-note">{doc.kind === "full" ? tr("inventory.post_note_full") : rows.length ? tr("inventory.post_note_partial") : tr("inventory.post_note_places")}</p>
      {pick.on ? <Bar doc items={[{ icon: "share", label: tr("kit.share"), disabled: !pick.on.length, title: tr("stock.pick_first"), onClick: () => onShare(shown.map(diffKey).filter((k) => pick.has(k))) }, { icon: "undo", label: tr("inventory.recount_selected"), short: tr("inventory.recount_sold"), disabled: !pick.on.length, title: tr("stock.pick_first"), onClick: () => again(shown.filter((r) => pick.has(diffKey(r)))) }]} /> : <Bar doc items={[...tools, { icon: "check", label: tr("inventory.post"), main: true, onClick: onPost }]} />}
      {row && (
        <DiffPage
          row={row}
          cost={can(env, "stock.products.view_cost")}
          hint={hint(row)}
          onClose={() => setOpen(null)}
          actions={
            <>
              {action("undo", tr("inventory.recount_this"), () => {
                setOpen(null);
                onRecount({ skus: [row.sku_id], places: [] }, tr("inventory.note_recount"));
              })}
              {row.pair_sku_id &&
                row.qty_diff < 0 &&
                (row.kind === "regrade" || row.regrade_off) &&
                action("check", tr(row.kind === "regrade" ? "inventory.regrade_remove" : "inventory.regrade_return"), () => {
                  const off = row.kind === "regrade";
                  setOpen(null);
                  void run("regrade", { sku_from: row.sku_id, sku_to: row.pair_sku_id, off }, tr(off ? "inventory.note_regrade_off" : "inventory.note_regrade_on"));
                })}
            </>
          }
        />
      )}
    </>
  );
}

function DiffPage({ row, cost, hint, actions, onClose }: { row: InventoryDiff; cost: boolean; hint: string | null; actions: ReactNode; onClose: () => void }) {
  return (
    <FormPanel doc step place="page" title={kindName(row.kind)} subtitle={row.place_code ? tr("inventory.place_lower", { place: row.place_code }) : undefined} onClose={onClose}>
      <div className="uk-inv-part">
        <p>{goodsName(row)}</p>
        {cost && row.cost_diff !== null && <p className="uk-text-soft">{tr("inventory.by_cost", { sum: signedMoney(row.cost_diff) })}</p>}
      </div>
      <dl className="uk-inv-cmp">
        <div>
          <dt>{tr("inventory.book")}</dt>
          <dd>{row.qty_book}</dd>
        </div>
        <div>
          <dt>{tr("inventory.fact")}</dt>
          <dd>{row.qty_fact}</dd>
        </div>
        <div>
          <dt>{tr("inventory.diff")}</dt>
          <dd>{signedQty(row.qty_diff)}</dd>
        </div>
      </dl>
      {hint && <p className="uk-inv-note">{hint}</p>}
      {actions}
    </FormPanel>
  );
}
