import { useContext, useEffect, useRef, useState } from "react";
import { FormTabs, Icon, type MoreItem } from "@retail/ui-kit";
import type { DocStepRow, DocSteps } from "@desktop/modules/stock/docSteps";
import { HeadSub } from "../app/DesktopScreen";
import { useEnv } from "../app/env";
import { PhotosShown, usePhotos } from "../app/photos";
import { tr } from "../i18n";
import { receiptByPhoto } from "../lists/defs";
import { CodeScanner } from "../scan/CodeScanner";
import { Bar } from "../ui/Bar";
import { Block, Btn, Facts, Line } from "../ui/parts";
import { Row, RowBody, Swipe } from "../ui/Row";
import { historyRow } from "./history";

type Tab = "goods" | "data";

/** Новый документ, где «Добавить товар» уже открывался сам: вернулись из Excel или с карточки — второй раз не нужно. */
const greeted = new Set<string>();

/**
 * Черновик приёмки, списания и переоценки (ADR-0149): сначала товары, потом данные и проведение. Действия — внизу,
 * справа то, что ведёт дальше: стрелка к данным, на данных — галочка «Провести». Правила и расчёты — экрана компьютера
 * (`DocSteps`).
 */
export function DocStepsScreen(d: DocSteps) {
  const env = useEnv();
  const setSub = useContext(HeadSub);
  const [tab, setTab] = useState<Tab>("goods");
  const [camera, setCamera] = useState(false);
  /** Отмеченные товары; `null` — строки открывают товар. */
  const [picked, setPicked] = useState<string[] | null>(null);
  /** Дальше не пустило: незаполненное — красным. */
  const [missed, setMissed] = useState(false);
  const data = useRef<HTMLDivElement>(null);
  const { busy, editable, onAdd } = d;
  // Код нашёлся — открыта панель товара: камера не нужна.
  useEffect(() => {
    if (busy) setCamera(false);
  }, [busy]);
  const photos = usePhotos(d.kind);
  const none = d.rows.length === 0;
  const goods = tr("m.step_goods");
  useEffect(() => {
    setSub([tr("kit.draft"), d.total].filter(Boolean).join(" · "));
  }, [setSub, d.total]);
  useEffect(() => () => setSub(null), [setSub]);

  // Новый документ начинается с товара: первый экран — сразу «Добавить товар».
  const start = useRef<() => void>(() => undefined);
  start.current = () => {
    const key = window.location.hash;
    if (!editable || !none || busy || greeted.has(key)) return;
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
    setPicked(null);
    setMissed(false);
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
    setMissed(true);
  };

  const drop = d.menu.find((m) => m.icon === "trash");
  const share = d.menu.find((m) => m.icon === "share");
  const excel = d.menu.find((m) => m.icon === "file" && m.href);
  const remove: MoreItem[] = drop ? [{ ...drop, danger: true }] : [];
  const tools: MoreItem[] = picked
    ? [
        { icon: "close", label: tr("kit.cancel"), onClick: () => setPicked(null) },
        {
          icon: "trash",
          label: tr("m.remove_picked", { count: picked.length }),
          danger: true,
          disabled: picked.length === 0,
          title: tr("m.pick_rows"),
          onClick: () => {
            d.onRemoveMany(picked);
            setPicked(null);
          },
        },
      ]
    : tab === "goods"
      ? [
          ...(editable
            ? [
                { icon: "search" as const, label: tr("stock.find_goods"), onClick: () => onAdd(true) },
                { icon: "barcode" as const, label: tr("m.scanner"), onClick: () => setCamera(true) },
                { icon: "plusBold" as const, label: tr("common.add_product"), onClick: () => onAdd() },
                ...(none ? [] : [{ icon: "readAll" as const, label: tr("m.pick_several"), onClick: () => setPicked([]) }]),
              ]
            : []),
          ...(none ? remove : []),
          { icon: "forward", label: tr("m.to_data"), main: "next", disabled: none, title: tr("common.add_one_product"), onClick: () => to("data") },
        ]
      : [...(share ? [share] : []), ...remove, ...(d.post ? [{ icon: "check" as const, label: tr("common.post"), main: "ok" as const, onClick: post }] : [])];
  return (
    <PhotosShown.Provider value={photos}>
      <div className="m-steps">
        <FormTabs label={tr("m.steps")} value={tab} items={[["goods", goods, d.rows.length], ["data", tr("m.step_data")]]} onChange={to} />
        <div className="m-steps__msg">
          {d.banners}
          {d.note && <p role="status">{d.note}</p>}
          {d.undo}
        </div>
        {tab === "goods" ? (
          <>
            {!none && (
              <div className="m-rows" data-wrap>
                {d.rows.map((r) => (
                  <Goods key={r.key} row={r} picked={picked?.includes(r.key)} onPick={picked ? () => setPicked(picked.includes(r.key) ? picked.filter((k) => k !== r.key) : [...picked, r.key]) : undefined} />
                ))}
              </div>
            )}
            {editable && !picked && (
              <button type="button" className={none ? "m-addbig" : "m-addrow"} onClick={() => onAdd()}>
                {none && (
                  <span role={missed ? "alert" : undefined} data-bad={missed || undefined}>
                    <b>{tr(missed ? "common.add_one_product" : "m.no_goods")}</b>
                    <small>{tr("m.no_goods_hint")}</small>
                  </span>
                )}
                <i>
                  <Icon name="plusBold" size={none ? 34 : 22} />
                </i>
                {tr("common.add_product")}
              </button>
            )}
          </>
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
            {editable && (excel || d.kind === "receipts") && (
              <div className="m-gap">
                <Block>
                  {excel && <Line icon="file" title={excel.label} onClick={() => (window.location.hash = excel.href ?? "")} />}
                  {d.kind === "receipts" && env.can("ai.chat") && <Line icon="photo" title={tr("m.add_by_photo")} onClick={() => void receiptByPhoto(env)} />}
                </Block>
              </div>
            )}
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
        <Bar items={tools} />
        {camera && <CodeScanner title={tr("m.scan_to_doc")} many hint={d.note ?? tr("m.scan_each_doc")} tray={<Btn kind="main" onClick={() => setCamera(false)}>{tr("m.scan_done")}</Btn>} onCode={d.onCode} onClose={() => setCamera(false)} />}
        {d.after}
      </div>
    </PhotosShown.Provider>
  );
}

/** Нажать — изменить количество и цену, сдвинуть влево — убрать; идёт выбор — отметить. */
function Goods({ row, picked, onPick }: { row: DocStepRow; picked?: boolean; onPick?: () => void }) {
  return (
    <Swipe
      label={[row.title, row.sizes, row.sub, row.value, row.tag, row.warn].filter(Boolean).join(", ")}
      right={row.onRemove && !onPick ? [{ key: "remove", label: tr("m.remove"), icon: "trash", tone: "bad", run: row.onRemove }] : []}
      selected={picked}
      onTap={onPick ?? row.onOpen}
    >
      <RowBody
        select={onPick && Boolean(picked)}
        both
        row={{ title: row.title, sub: [row.sizes, row.sub].filter(Boolean).join(" · "), value: row.value, photo: row.photo, tag: row.warn ? { text: row.warn, tone: "bad" } : row.tag ? { text: row.tag, tone: "mute" } : undefined }}
      />
    </Swipe>
  );
}
