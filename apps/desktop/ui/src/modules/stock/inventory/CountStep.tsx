import { useEffect, useState } from "react";
import {
  Banner,
  Button,
  ColumnsMenu,
  CurrentPlace,
  DataTable,
  Dialog,
  DocSection,
  GuideCards,
  Icon,
  IconButton,
  NextStep,
  PlaceTiles,
  ProductResult,
  ProductSearch,
  ProgressBar,
  QtyStepper,
  SectionBar,
  StatusPill,
  StepFoot,
  fold,
  type Column,
  usePhone,
} from "@retail/ui-kit";
import { api, type InventoryFound, type InventoryLine, type InventoryPlace, type InventoryStep, type InventoryView } from "../../../api/client";
import { noText } from "../../../app/docNumber";
import { tr } from "../../../i18n";
import { productRows, type StockEnv } from "../env";
import { stockHref, unitsText, type Units } from "../kinds";
import { useStoredView } from "../receipt/ReceiptDoc";
import { PlacePicker } from "./PlacePicker";
import { goodsName } from "./text";

/** Шаг счёта; `say` — своё сообщение вместо «что изменилось». Возвращает, получилось ли. */
export type RunStep = (step: InventoryStep, body?: unknown, say?: string) => Promise<boolean>;

/**
 * «Счёт по местам» (макет InventoryDoc, ТЗ «Инвентаризация. Счёт»): бейдж → метка места → товары → «Место готово».
 * Сколько числится, здесь не показывается — сервер этого и не отдаёт.
 */
export function CountStep({
  env,
  doc,
  units,
  finishes,
  run,
  onScan,
  onCounter,
  onFinish,
  onRelease,
  onManual,
}: {
  env: StockEnv;
  doc: InventoryView;
  units: Units;
  /** Завершает счёт тот, кто сверяет и проводит. */
  finishes: boolean;
  run: RunStep;
  onScan: (code: string) => void;
  onCounter: () => void;
  onFinish: () => void;
  /** Освободить место, которое считает другой сотрудник. */
  onRelease: (place: InventoryPlace) => void;
  /** Открыто окно «сколько штук» — сканер документа молчит. */
  onManual: (open: boolean) => void;
}) {
  const [picked, setPicked] = useState<InventoryFound | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [qty, setQty] = useState(1);
  const [badQty, setBadQty] = useState(false);
  const { counter, current } = doc;
  const full = doc.kind === "full";
  const left = doc.places_total - doc.places_done;
  const canRelease = finishes && doc.places.some((p) => p.state === "busy");
  const hints = [doc.places_done > 0 && tr("inventory.recount_hint"), canRelease && tr("inventory.release_hint")].filter(Boolean);
  const tileClick = (p: InventoryPlace) => {
    if (p.state === "done" || p.state === "todo") return () => void run("place", { location_id: p.location_id });
    return p.state === "busy" && finishes ? () => onRelease(p) : undefined;
  };

  // Место открыли сканером поверх окна выбора — окно больше не нужно.
  useEffect(() => setChoosing(false), [current?.location_id]);
  useEffect(() => {
    onManual(picked !== null);
    // Курсор не остаётся в поиске: следующий скан — метка места или товар, а не текст запроса.
    if (!picked && document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
  }, [picked, onManual]);

  const columns: Column<InventoryLine>[] = [
    {
      key: "product",
      title: tr("kit.product"),
      flex: true,
      render: (l) => (
        <>
          {l.name} {l.manual && <StatusPill kind="mute">{tr("pages.manual")}</StatusPill>}
        </>
      ),
    },
    { key: "article", width: 110, hideBelow: 700, title: tr("common.article"), render: (l) => l.article },
    { key: "size", width: 70, title: tr("kit.size"), render: (l) => l.size_label ?? "—" },
    { key: "qty", width: 90, title: tr("inventory.fact"), render: (l) => <b>{l.qty}</b> },
    {
      key: "x",
      title: "",
      width: 52,
      render: (l) => (
        <IconButton label={tr("inventory.remove_line", { goods: goodsName(l) })} onClick={() => void run("remove", { sku_id: l.sku_id }, tr("inventory.note_removed", { goods: goodsName(l) }))}>
          <Icon name="close" size={18} strokeWidth={2} />
        </IconButton>
      ),
    },
  ];
  const [view, setView] = useStoredView("inventory.count", columns);

  // У телефона вместо сканера — камера.
  const ready = tr(usePhone() ? "inventory.camera_ready" : "inventory.scanner_ready");

  const goodsQty = current ? unitsText(units, current.qty) : "";
  const placeQty = (p: InventoryPlace) => unitsText(units, p.qty) || tr("inventory.empty_place");
  const tileNote: Record<string, (p: InventoryPlace) => string> = {
    done: (p) => tr("inventory.tile_done", { qty: placeQty(p) }),
    current: () => tr("inventory.tile_current"),
    busy: (p) => tr("inventory.tile_busy", { name: p.by ?? "" }),
    todo: () => tr("inventory.tile_todo"),
  };

  return (
    <>
      <GuideCards
        label={tr("inventory.guide")}
        items={[
          {
            key: "badge",
            title: counter ? tr("inventory.guide_counts", { name: counter.name }) : tr("inventory.guide_badge"),
            note: tr(counter ? "inventory.guide_counts_hint" : "inventory.guide_or_pin"),
            state: counter ? "done" : "active",
            onClick: counter ? undefined : onCounter,
          },
          {
            key: "place",
            title: tr("inventory.guide_place"),
            note: current ? tr("inventory.place_named", { place: current.location_code }) : tr("inventory.guide_place_hint"),
            state: current ? "done" : counter ? "active" : "later",
            onClick: counter && !current ? () => setChoosing(true) : undefined,
          },
          {
            key: "goods",
            title: tr("inventory.guide_goods"),
            note: current ? tr("inventory.guide_on_place", { qty: goodsQty || "0", place: current.location_code }) : tr("inventory.guide_goods_hint"),
            state: current ? "active" : "later",
          },
        ]}
      />
      <CurrentPlace
        label={tr("inventory.current_place")}
        code={current?.location_code ?? "—"}
        note={current ? [tr("inventory.counts", { name: counter?.name ?? "" }), goodsQty].filter(Boolean).join(" · ") : tr("inventory.no_place")}
        tools={
          <>
            {counter && (
              <Button variant="secondary" onClick={onCounter}>
                {tr("inventory.other_counts")}
              </Button>
            )}
            {current && (
              <ColumnsMenu
                columns={columns.filter((c) => c.title).map((c, i) => ({ key: c.key, title: c.title, locked: i === 0 }))}
                order={view.order}
                hidden={view.hidden}
                onChange={(n) => setView({ ...view, order: n.order, hidden: n.hidden })}
                onReset={() => setView(null)}
              />
            )}
          </>
        }
      >
        {!counter && (
          <NextStep title={tr("inventory.guide_badge")} note={ready}>
            <Button variant="primary" onClick={onCounter}>
              {tr("inventory.enter_pin")}
            </Button>
          </NextStep>
        )}
        {counter && !current && full && left === 0 && <NextStep title={tr("inventory.all_counted")} note={tr("inventory.all_counted_hint")} />}
        {counter && !current && !(full && left === 0) && (
          <NextStep title={tr("inventory.guide_place")} note={ready}>
            <Button variant={doc.places_done > 0 ? "secondary" : "primary"} onClick={() => setChoosing(true)}>
              {tr("inventory.pick_from_list")}
            </Button>
          </NextStep>
        )}
        {current && (
          <>
            {current.also_in !== null && (
              <Banner kind="warn">{tr("inventory.also_counted", { place: current.location_code, n: noText(current.also_in) })}</Banner>
            )}
            <SectionBar>
              <div className="uk-wo-search">
                <ProductSearch<InventoryFound>
                  label={tr("inventory.find_no_barcode")}
                  placeholder={tr("inventory.no_barcode")}
                  search={(q) => api.inventoryGoods(env.session, q)}
                  exact={(p, q) => fold(p.article) === fold(q)}
                  keyOf={(p) => p.sku_id}
                  onPick={(p) => {
                    setQty(1);
                    setBadQty(false);
                    setPicked(p);
                  }}
                  onCode={onScan}
                  renderRow={(p) => <ProductResult name={goodsName(p)} meta={tr("common.article_short", { article: p.article })} />}
                  autoFocus={false}
                />
              </div>
            </SectionBar>
            {current.lines.length === 0 ? (
              <div className="uk-ds__empty">{tr("inventory.scan_or_empty")}</div>
            ) : (
              <DataTable
                caption={tr("inventory.place_goods", { place: current.location_code })}
                columns={columns}
                rows={current.lines}
                rowKey={(l) => l.sku_id}
                rowHref={productRows(env.me.permissions)}
                rowLabel={goodsName}
                rowTone={(l) => (l.sku_id === current.last_sku ? "active" : undefined)}
                order={view.order}
                hidden={view.hidden}
                minWidth={480}
              />
            )}
            <SectionBar foot>
              <span>{tr("inventory.blind")}</span>
              <span className="uk-dsbar__btns">
                {current.lines.length > 0 && (
                  <Button variant="secondary" onClick={() => void run("undo", {}, tr("inventory.note_undone"))}>
                    {tr("inventory.undo")}
                  </Button>
                )}
                <Button variant="primary" onClick={() => void run("done")}>
                  {current.lines.length ? tr("inventory.place_done", { qty: goodsQty }) : tr("inventory.place_empty")}
                </Button>
              </span>
            </SectionBar>
          </>
        )}
      </CurrentPlace>
      {(full || doc.places.length > 0) && (
        <DocSection
          title={full ? tr("inventory.places_ready", { done: doc.places_done, total: doc.places_total }) : tr("inventory.places_counted", { n: doc.places_done })}
          label={tr("inventory.places")}
          tools={hints.length > 0 && <span className="uk-text-soft">{hints.join(". ")}</span>}
        >
          {full && <ProgressBar label={tr("inventory.places")} value={doc.places_done} max={doc.places_total} />}
          <PlaceTiles
            items={doc.places.map((p) => ({
              key: p.location_id,
              code: p.code,
              note: (tileNote[p.state] ?? tileNote.todo)(p),
              state: p.state === "done" || p.state === "current" || p.state === "busy" ? p.state : "todo",
              onClick: tileClick(p),
            }))}
          />
        </DocSection>
      )}
      <StepFoot>
        {full && left > 0 && <span className="uk-stepfoot__note">{tr("inventory.places_left", { n: left })}</span>}
        {!full && (
          <Button
            variant="secondary"
            onClick={() => {
              window.location.hash = stockHref("inventory");
            }}
          >
            {tr("inventory.later")}
          </Button>
        )}
        {finishes && (
          <Button variant="primary" disabled={doc.places_done === 0 || (full && left > 0)} onClick={onFinish}>
            {tr("inventory.finish")}
          </Button>
        )}
      </StepFoot>
      {choosing && (
        <PlacePicker
          env={env}
          onPick={(location_id) => {
            setChoosing(false);
            void run("place", { location_id });
          }}
          onClose={() => setChoosing(false)}
        />
      )}
      {picked && (
        <Dialog title={goodsName(picked)} onClose={() => setPicked(null)}>
          {/* Enter в количестве добавляет товар (замечание 467). */}
          <form
            className="uk-dialog__form"
            onSubmit={(e) => {
              e.preventDefault();
              if (badQty) return;
              void run("add", { sku_id: picked.sku_id, qty });
              setPicked(null);
            }}
          >
            <QtyStepper label={tr("inventory.how_many")} value={qty} onChange={setQty} rules={{ min: 1, max: 9999, decimals: 0 }} onInvalid={setBadQty} />
            <div className="uk-dialog__actions">
              <Button variant="secondary" onClick={() => setPicked(null)}>
                {tr("kit.cancel")}
              </Button>
              <Button type="submit" variant="primary" disabled={badQty}>
                {tr("kit.add_parts")}
              </Button>
            </div>
          </form>
        </Dialog>
      )}
    </>
  );
}
