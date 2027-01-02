import { useContext, useEffect, useRef, useState } from "react";
import { ConfirmDialog, EmptyPart, FormTabs, PickAll, PickHead, useRowPick, type MoreItem } from "@retail/ui-kit";
import { countGoods, type DocStepRow, type DocSteps } from "@desktop/modules/stock/docSteps";
import { hashParam } from "@desktop/modules/stock/kinds";
import { HeadSub } from "../app/DesktopScreen";
import { useEnv } from "../app/env";
import { GoodsRow } from "../app/kit";
import { PhotosShown, usePhotos } from "../app/photos";
import { tr } from "../i18n";
import { receiptByPhoto } from "../lists/defs";
import { CodeScanner } from "../scan/CodeScanner";
import { Bar } from "../ui/Bar";
import { Block, Btn, Facts, Line } from "../ui/parts";
import { Row } from "../ui/Row";
import { historyRow } from "./history";

type Tab = "goods" | "data";

/** Новый документ, где «Добавить товар» уже открывался сам: вернулись из Excel или с карточки — второй раз не нужно. */
const greeted = new Set<string>();

/**
 * Черновик приёмки, списания и переоценки (ADR-0149): сначала товары, потом данные и проведение. Действия — внизу,
 * завершающее — галочкой в шапке: на товарах ведёт к данным, на данных проводит. Правила и расчёты — экрана компьютера
 * (`DocSteps`).
 */
export function DocStepsScreen(d: DocSteps) {
  const env = useEnv();
  const setSub = useContext(HeadSub);
  const [tab, setTab] = useState<Tab>("goods");
  const [camera, setCamera] = useState(false);
  const pick = useRowPick(d.rows.map((r) => r.key));
  const picked = pick.on;
  const [asking, setAsking] = useState(false);
  const data = useRef<HTMLDivElement>(null);
  const { busy, editable, onAdd } = d;
  // Код нашёлся — открыта панель товара: камера не нужна.
  useEffect(() => {
    if (busy) setCamera(false);
  }, [busy]);
  const photos = usePhotos(d.kind);
  const none = d.rows.length === 0;
  const goods = tr("m.step_goods");
  const count = picked?.length ?? null;
  const stop = pick.stop;
  const stopRef = useRef(stop);
  stopRef.current = stop;
  useEffect(() => {
    if (count === null) setSub({ sub: [tr("kit.draft"), d.total].filter(Boolean).join(" · "), edits: true });
    else setSub({ title: tr("m.selected", { n: count }), sub: "", onClose: () => stopRef.current() });
  }, [setSub, d.total, count]);
  useEffect(() => () => setSub(null), [setSub]);

  // Новый документ начинается с товара: первый экран — сразу «Добавить товар».
  const start = useRef<() => void>(() => undefined);
  start.current = () => {
    const key = window.location.hash;
    // Пришли с товаром или штрихкодом (из карточки, со сканера) — его открывает сам документ.
    if (!editable || !none || busy || greeted.has(key) || hashParam(key, "product") || hashParam(key, "code")) return;
    greeted.add(key);
    onAdd();
  };
  useEffect(() => start.current(), []);

  const to = (next: Tab) => {
    if (editable && tab === "data" && next !== "data") {
      const wrong = data.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
      if (wrong) {
        wrong.focus();
        return env.toast(tr("m.fix_field"));
      }
    }
    stop();
    setTab(next);
  };
  const post = () => {
    if (!d.post) return;
    const wrong = data.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (wrong) {
      wrong.focus();
      return env.toast(tr("m.fix_field"));
    }
    if (d.post.blocked === null) return d.post.onClick();
    env.toast(d.post.blocked);
    setTab("goods");
  };

  const drop = d.menu.find((m) => m.icon === "trash");
  const share = d.menu.find((m) => m.icon === "share");
  const excel = d.menu.find((m) => m.icon === "file" && m.href);
  const { group } = d;
  const noPick = { disabled: !picked?.length, title: tr("m.pick_rows") };
  const tools: MoreItem[] = picked
    ? [
        { icon: "share", label: tr("kit.share"), ...noPick, onClick: () => d.onShareMany(picked) },
        { icon: "trash", label: tr("m.remove_picked", { count: picked.length }), danger: true, ...noPick, onClick: () => setAsking(true) },
        ...(group ? [{ icon: group.icon, label: group.label, short: group.label, ...noPick, onClick: () => group.run(picked, stop) }] : []),
      ]
    : [
        ...(share ? [share] : []),
        ...(tab === "goods"
          ? [
              ...(editable
                ? [
                    { icon: "search" as const, label: tr("stock.find_goods"), onClick: () => onAdd(true) },
                    { icon: "barcode" as const, label: tr("m.scanner"), onClick: () => setCamera(true) },
                    { icon: "plusBold" as const, label: tr("common.add_product"), onClick: () => onAdd() },
                  ]
                : []),
              { icon: "forward" as const, label: tr("m.to_data"), main: true, badge: d.rows.filter((r) => r.warn).length || undefined, onClick: () => to("data") },
            ]
          : [...(drop ? [{ ...drop, danger: true }] : []), ...(d.post && !none ? [{ icon: "check" as const, label: tr("common.post"), main: true, onClick: post }] : [])]),
      ];
  const loads = editable && (excel || d.kind === "receipts") && (
    <div className="m-gap">
      <Block>
        {excel && <Line icon="file" title={excel.label} onClick={() => (window.location.hash = excel.href ?? "")} />}
        {d.kind === "receipts" && env.can("ai.chat") && <Line icon="photo" title={tr("m.add_by_photo")} onClick={() => void receiptByPhoto(env)} />}
      </Block>
    </div>
  );
  const empty = (title: string, text: string) => (
    <>
      <EmptyPart title={title} text={text} icon="plusBold" action={tr("common.add_product")} onClick={editable ? () => onAdd() : undefined} />
      {loads}
    </>
  );
  return (
    <PhotosShown.Provider value={photos}>
      <div className="m-steps">
        {!picked && <FormTabs label={tr("m.steps")} value={tab} items={[["goods", goods, d.rows.length], ["data", tr("m.step_data")]]} onChange={to} />}
        <div className="m-steps__msg">
          {d.banners}
          {d.note && <p role="status">{d.note}</p>}
          {d.undo}
        </div>
        {tab === "goods" ? (
          none ? (
            empty(tr("m.no_goods"), tr(d.kind === "receipts" ? "m.no_goods_hint" : "m.no_goods_stock"))
          ) : (
            <>
              {picked ? <PickAll on={pick.all} label={tr(pick.all ? "stock.pick_none" : "stock.pick_all")} count={String(d.rows.length)} onClick={pick.toggleAll} /> : editable && <PickHead text={countGoods(d.rows.length)} onPick={() => pick.start()} />}
              <div className="m-rows" data-wrap>
                {d.rows.map((r) => (
                  <Goods key={r.key} row={r} picked={picked ? pick.has(r.key) : undefined} onToggle={() => pick.toggle(r.key)} onStart={editable ? () => pick.start(r.key) : undefined} />
                ))}
              </div>
            </>
          )
        ) : none && editable ? (
          empty(tr("stock.goods_missing"), tr("stock.goods_missing_hint"))
        ) : (
          <>
            <div ref={data}>
              <Block>{d.head ?? <p className="m-note">{d.summary}</p>}</Block>
            </div>
            <h2 className="m-group">{tr("m.totals")}</h2>
            <Block>
              <Facts items={[{ label: goods, value: String(d.rows.length), onOpen: () => to("goods") }, ...d.totals]} />
              {d.post?.blocked && (
                <p className="m-note" data-bad="">
                  {d.post.blocked}
                </p>
              )}
            </Block>
            {d.rows.some((r) => r.warn) && (
              <div className="m-rows m-gap">
                {d.rows.filter((r) => r.warn).map((r) => (
                  <Goods key={r.key} row={r} />
                ))}
              </div>
            )}
            {loads}
            {(d.history ?? []).length > 0 && (
              <>
                <h2 className="m-group">{tr("common.history")}</h2>
                <div className="m-rows" data-wrap>
                  {(d.history ?? []).map((h, i) => (
                    <Row key={`${h.at}${i}`} row={historyRow(h)} />
                  ))}
                </div>
              </>
            )}
          </>
        )}
        {d.saved && (
          <p className="m-steps__saved" role="status">
            {d.saved}
          </p>
        )}
        <Bar doc items={tools} />
        {camera && <CodeScanner title={tr("m.scan_to_doc")} many hint={d.note ?? tr("m.scan_each_doc")} tray={<Btn kind="main" onClick={() => setCamera(false)}>{tr("m.scan_done")}</Btn>} onCode={d.onCode} onClose={() => setCamera(false)} />}
        {asking && picked && (
          <ConfirmDialog
            title={tr("m.remove_goods_q", { goods: countGoods(picked.length) })}
            okLabel={tr("common.delete")}
            pin={false}
            onConfirm={async () => {
              d.onRemoveMany(picked);
              setAsking(false);
              stop();
            }}
            onClose={() => setAsking(false)}
          />
        )}
        {d.after}
      </div>
    </PhotosShown.Provider>
  );
}

/** Нажать — открыть товар, вправо — «Выбрать», влево — «Удалить»; идёт выбор — отметить. */
function Goods({ row, picked, onToggle, onStart }: { row: DocStepRow; picked?: boolean; onToggle?: () => void; onStart?: () => void }) {
  return (
    <GoodsRow
      title={row.title}
      sub={[row.sizes, row.sub].filter(Boolean).join(" · ")}
      value={row.value}
      photo={row.photo}
      tag={row.warn ?? row.tag}
      tone={row.warn ? "bad" : undefined}
      picked={picked}
      left={onStart && [{ key: "pick", label: tr("kit.choose_rows"), icon: "readAll", tone: "main", run: onStart }]}
      right={row.onRemove && [{ key: "remove", label: tr("common.delete"), icon: "trash", tone: "bad", run: row.onRemove }]}
      onHold={onStart}
      onClick={picked === undefined ? row.onOpen : onToggle}
    />
  );
}
