import { useEffect, useMemo, useState } from "react";
import { ConfirmDialog, PickAll, Button, PickList, Skeleton, fold, formatMoney, plural, usePhone, type MoreItem, type PhoneKit } from "@retail/ui-kit";
import { api, type ProductRow, type StockProduct } from "../../api/client";
import { tr, trForms } from "../../i18n";
import { countGoods, sizesText } from "./docSteps";
import { SEASONS } from "./kinds";

/** Сколько строк показано сразу; остальные — кнопкой или поиском. */
const PORTION = 60;
const IDLE = [30, 60, 90];

/** Товары в наличии для выбора на телефоне; `null` — ещё грузятся или список открыть нельзя (`failed`). */
export function useGoods(session: string, on: boolean): { goods: ProductRow[] | null; failed: boolean; retry: () => void } {
  const [goods, setGoods] = useState<ProductRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (!on) return;
    let live = true;
    setFailed(false);
    api.productList(session).then(
      (d) => live && setGoods(d.rows.filter((g) => g.qty > 0)),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [session, on, turn]);
  return { goods, failed, retry: () => setTurn((n) => n + 1) };
}

/** Товар списка — со складскими размерами, как его отдаёт поиск документов. */
export async function stockOf(session: string, g: Pick<ProductRow, "article" | "product_id">): Promise<StockProduct | null> {
  return (await api.searchProducts(session, g.article)).find((p) => p.product_id === g.product_id) ?? null;
}

/** Кнопки слева внизу, пока выбирают товар: «Найти» и камера вместо сканера. */
export const pickTools = (phone: PhoneKit | null, find: boolean, setFind: (on: boolean) => void): MoreItem[] => [
  { icon: "search", label: tr("stock.find_goods"), on: find, onClick: () => setFind(!find) },
  ...(phone?.scan ? [{ icon: "barcode" as const, label: tr("stock.scan"), onClick: phone.scan }] : []),
];

const values = (goods: ProductRow[] | null, pick: (g: ProductRow) => string | null) => [...new Set((goods ?? []).map(pick).filter((v): v is string => Boolean(v)))].sort((a, b) => a.localeCompare(b, "ru"));

/** Вышли из выбора, а товары отмечены: добавить их или нет. */
export const LeavePicked = ({ onAdd, onDrop, onStay }: { onAdd: () => void; onDrop: () => void; onStay: () => void }) => (
  <ConfirmDialog title={tr("stock.add_picked_q")} okLabel={tr("kit.add_parts")} danger={false} pin={false} other={{ label: tr("stock.dont_add"), onClick: onDrop }} onConfirm={async () => onAdd()} onClose={onStay} />
);

/**
 * Телефон: выбор товара в документ списком того, что есть в наличии (ADR-0149). `picked` — отмечают несколько, сверху
 * отбор по типу, сезону, поставщику и дням без продаж; вместе с `onPick` отмечают кружком слева, а нажатие на строку,
 * пока ничего не отмечено, открывает размеры одного товара. Отмеченное при новом отборе и поиске остаётся.
 */
export function GoodsPick({
  list: { goods, failed, retry },
  find,
  picked,
  off = [],
  offTag,
  noteOf,
  onPick,
  onPicked,
}: {
  list: ReturnType<typeof useGoods>;
  /** Открыто поле поиска. */
  find: boolean;
  picked?: Set<string>;
  /** Уже в документе: видны, но не выбираются. */
  off?: string[];
  offTag?: string;
  /** «В документе: 3» — у товара, который в документе уже есть. */
  noteOf?: (g: ProductRow) => string | undefined;
  onPick?: (g: ProductRow) => void;
  onPicked?: (ids: Set<string>) => void;
}) {
  const Goods = usePhone()?.Goods;
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const [season, setSeason] = useState("");
  const [supplier, setSupplier] = useState("");
  const [idle, setIdle] = useState("");
  const [shown, setShown] = useState(PORTION);
  useEffect(() => {
    if (!find) setQ("");
  }, [find]);
  useEffect(() => setShown(PORTION), [q, type, season, supplier, idle]);
  const types = useMemo(() => values(goods, (g) => g.product_type), [goods]);
  const suppliers = useMemo(() => values(goods, (g) => g.supplier), [goods]);
  /** Товар берут целиком: размеры не спрашивают. */
  const entire = picked !== undefined && !onPick;
  const words = fold(q.trim()).split(/\s+/).filter(Boolean);
  const found = (goods ?? []).filter(
    (g) =>
      (words.length > 0 || ((!type || g.product_type === type) && (!season || g.season === season) && (!supplier || g.supplier === supplier) && (!idle || (g.idle_days ?? 0) >= Number(idle)))) &&
      words.every((w) => fold([g.name, g.article, g.factory_article, g.brand].filter(Boolean).join(" ")).includes(w)),
  );
  if (!Goods) return null;
  if (failed)
    return (
      <div className="uk-gp__none" role="alert">
        <p>{tr("common.product_load_failed_reopen")}</p>
        <Button variant="text" onClick={retry}>
          {tr("kit.retry")}
        </Button>
      </div>
    );
  if (!goods) return <Skeleton />;
  const free = found.filter((g) => !off.includes(g.product_id));
  const whole = picked !== undefined && free.length > 0 && free.every((g) => picked.has(g.product_id));
  const toggle = (ids: string[], on: boolean) => {
    const next = new Set(picked);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    onPicked?.(next);
  };
  const filter = (label: string, value: string, any: string, options: [string, string][], onChange: (v: string) => void) => (
    <label className="uk-gp__f">
      <span>{label}</span>
      <PickList label={label} value={value} options={[["", any], ...options]} onChange={onChange} />
    </label>
  );
  return (
    <div className="uk-gp" data-no-dirty>
      {find && <input type="search" className="uk-gp__q" aria-label={tr("common.find_product")} placeholder={tr("common.search_placeholder")} value={q} autoFocus onChange={(e) => setQ(e.target.value)} />}
      {entire && !find && (
        <div className="uk-gp__filters">
          {filter(tr("common.type"), type, tr("stock.any"), types.map((v) => [v, v]), setType)}
          {filter(tr("common.season"), season, tr("stock.any"), SEASONS, setSeason)}
          {filter(tr("common.supplier"), supplier, tr("stock.any"), suppliers.map((v) => [v, v]), setSupplier)}
          {filter(tr("stock.idle"), idle, tr("stock.any_idle"), IDLE.map((d) => [String(d), tr("stock.idle_from", { days: `${d} ${plural(d, trForms("common.day_forms"))}` })]), setIdle)}
        </div>
      )}
      {entire && free.length > 0 && (
        <PickAll on={whole} label={tr(whole ? "stock.pick_none" : "stock.pick_all")} count={countGoods(free.length)} onClick={() => toggle(free.map((g) => g.product_id), !whole)} />
      )}
      {found.length === 0 && <p className="uk-gp__none">{tr("kit.nothing_found")}</p>}
      <Goods
        rows={found.slice(0, shown).map((g) => {
          const taken = off.includes(g.product_id);
          const sizes = g.sizes.filter((s) => s.qty > 0 && s.label).map((s) => s.label);
          return {
            key: g.product_id,
            title: g.name,
            // Несколько — важен остаток и сколько лежит; один — его размеры и артикул.
            sub: entire ? [sizesText(g.sizes.filter((s) => s.qty > 0).map((s) => ({ size_label: s.label, qty: s.qty }))), g.idle_days ? tr("promos.idle_for", { days: g.idle_days, forms: plural(g.idle_days, trForms("common.day_forms")) }) : ""].filter(Boolean).join(" · ") : [sizes.join(", "), g.factory_article ?? g.article].filter(Boolean).join(" · "),
            value: formatMoney(g.price),
            photo: g.photo_file_id,
            tag: taken ? offTag : noteOf?.(g),
            off: taken,
            picked: picked && (taken || picked.has(g.product_id)),
            onCheck: picked && onPick ? () => toggle([g.product_id], !picked.has(g.product_id)) : undefined,
            onClick: () => (picked && (entire || picked.size > 0) ? toggle([g.product_id], !picked.has(g.product_id)) : onPick?.(g)),
          };
        })}
      />
      {found.length > shown && (
        <Button variant="text" onClick={() => setShown(shown + PORTION * 3)}>
          {tr("stock.show_more", { count: found.length - shown })}
        </Button>
      )}
    </div>
  );
}
