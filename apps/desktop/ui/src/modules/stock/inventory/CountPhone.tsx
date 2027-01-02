import { useEffect, useRef, useState, type ReactNode } from "react";
import { ActionRow, Banner, Button, ConfirmDialog, CountStepper, EmptyPart, FindField, FormPanel, FormTabs, PickAll, PickHead, ProgressBar, usePhone, useRowPick, type MoreItem, type PhoneGoods } from "@retail/ui-kit";
import { api, type InventoryFound, type InventoryLine, type InventoryPlace, type InventoryView } from "../../../api/client";
import { noText } from "../../../app/docNumber";
import { tr } from "../../../i18n";
import { countGoods } from "../docSteps";
import { errorText, type StockEnv } from "../env";
import { unitsText, type Units } from "../kinds";
import type { RunStep } from "./CountStep";
import { PlacePicker } from "./PlacePicker";
import { STATUS_TEXT, goodsName, placesCount } from "./text";

const PLACE_TAG: Record<string, [NonNullable<PhoneGoods["tone"]>, string]> = {
  done: ["ok", tr("inventory.pill_done")],
  current: ["info", tr("inventory.pill_current")],
  todo: ["mute", tr("inventory.pill_todo")],
};

/** Вкладки инвентаризации на телефоне: «Счёт» и «Сверка» — это статус документа на сервере, как шаги на компьютере. */
export function InventoryTabs({ step, onStep }: { step: "count" | "review"; onStep: (s: "count" | "review") => void }) {
  return (
    <FormTabs
      label={tr("inventory.guide")}
      value={step}
      items={[
        ["count", tr("inventory.tab_count")],
        ["review", tr("inventory.review")],
      ]}
      onChange={(s) => s !== step && onStep(s)}
    />
  );
}

/** Идёт выбор строк: шапка телефона — «Выбрано: 2» и крестик, внизу — действия с отмеченным. */
export function usePickTitle(on: string[] | null, sub: string, stop: () => void) {
  const head = usePhone()?.sub;
  const n = on?.length ?? null;
  const end = useRef(stop);
  end.current = stop;
  useEffect(() => {
    if (!head || n === null) return;
    head("", { title: tr("kit.selected_count", { selected: n }), onClose: () => end.current() });
    return () => head(sub);
  }, [head, n, sub]);
}

/**
 * «Счёт» на телефоне (ADR-0149): места списком, место — своей страницей с «−», «+» и камерой внизу. Сколько числится,
 * здесь не показывается — сервер этого и не отдаёт.
 */
export function CountPhone({
  env,
  doc,
  units,
  finishes,
  messages,
  tools,
  onShare,
  run,
  onCounter,
  onFinish,
  onRelease,
}: {
  env: StockEnv;
  doc: InventoryView;
  units: Units;
  /** Завершает счёт тот, кто сверяет и проводит. */
  finishes: boolean;
  /** Ошибка шага — на странице места. */
  messages: ReactNode;
  /** «Поделиться» и «Отменить счёт». */
  tools: MoreItem[];
  /** «Поделиться» отмеченными местами: лист счёта и опись по ним. */
  onShare: (places: string[]) => void;
  run: RunStep;
  onCounter: () => void;
  onFinish: () => void;
  onRelease: (place: InventoryPlace) => void;
}) {
  const phone = usePhone();
  const [inPlace, setInPlace] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [clearing, setClearing] = useState<string[] | null>(null);
  const { counter, current } = doc;
  const full = doc.kind === "full";
  const left = doc.places_total - doc.places_done;
  const at = current?.location_id;
  // Место открыли сканером или из списка — сразу его страница; вернулись в документ — список мест.
  const known = useRef(at);
  useEffect(() => {
    if (at !== known.current) setInPlace(at !== undefined);
    known.current = at;
    setChoosing(false);
  }, [at]);

  // Открыли посчитанное место: его счёт можно исправить. Ничего не поменяли — место остаётся посчитанным.
  const kept = useRef<{ place: string; lines: string } | null>(null);
  const sameLines = (c: InventoryView["current"]) => JSON.stringify((c?.lines ?? []).map((l) => [l.sku_id, l.qty]).sort());
  useEffect(() => {
    if (current && kept.current?.place === current.location_id && !kept.current.lines) kept.current.lines = sameLines(current);
  }, [current]);
  const tap = (p: InventoryPlace) => {
    if (p.state === "current") return () => setInPlace(true);
    if (p.state === "busy") return finishes ? () => onRelease(p) : undefined;
    if (!counter) return onCounter;
    return () => {
      const keep = p.state === "done";
      kept.current = keep ? { place: p.location_id, lines: "" } : null;
      void run("place", { location_id: p.location_id, keep }, keep ? "" : undefined);
    };
  };
  const leavePlace = () => {
    setInPlace(false);
    if (current && kept.current?.place === current.location_id && kept.current.lines === sameLines(current)) void run("done", {}, "");
  };
  // Очистить можно то, что посчитано или начато здесь; чужое начатое место сначала освобождают.
  const own = doc.places.filter((p) => counter && (p.state === "done" || p.state === "current")).map((p) => p.location_id);
  const pick = useRowPick(own);
  usePickTitle(pick.on, [STATUS_TEXT[doc.status], tr(full ? "inventory.full" : "inventory.partial").toLowerCase()].join(" · "), pick.stop);
  const scan: MoreItem[] = phone?.scan ? [{ icon: "barcode", label: tr("stock.scan"), onClick: phone.scan }] : [];
  const Bar = phone?.Bar;
  return (
    <>
      {full && !pick.on && (
        <div className="uk-inv-progress">
          <p>
            <span>{tr("inventory.places_done")}</span>
            <b>{tr("inventory.of", { done: doc.places_done, total: doc.places_total })}</b>
          </p>
          <ProgressBar label={tr("inventory.places")} value={doc.places_done} max={doc.places_total} />
        </div>
      )}
      {pick.on ? <PickAll on={pick.all} label={tr(pick.all ? "stock.pick_none" : "stock.pick_all")} count={String(own.length)} onClick={pick.toggleAll} /> : own.length > 0 && <PickHead text={placesCount(doc.places.length)} onPick={() => pick.start()} />}
      {phone && doc.places.length > 0 && (
        <phone.Goods
          label={tr("inventory.places")}
          rows={doc.places.map((p) => {
            const [tone, tag] = PLACE_TAG[p.state] ?? ["warn", tr("inventory.tile_busy", { name: p.by ?? "" })];
            const mine = own.includes(p.location_id);
            return {
              key: p.location_id,
              title: tr("inventory.place_named", { place: p.code }),
              sub: unitsText(units, p.qty) || (p.state === "done" ? tr("inventory.empty_place") : ""),
              value: "",
              photo: null,
              icon: "stock",
              tag,
              tone,
              off: pick.on !== null && !mine,
              picked: pick.on ? pick.has(p.location_id) : undefined,
              left: mine ? [{ key: "pick", label: tr("kit.choose_rows"), icon: "readAll", tone: "main", run: () => pick.start(p.location_id) }] : [],
              right: mine ? [{ key: "clear", label: tr("inventory.clear"), icon: "trash", tone: "bad", run: () => setClearing([p.location_id]) }] : [],
              onHold: mine ? () => pick.start(p.location_id) : undefined,
              onClick: pick.on ? () => pick.toggle(p.location_id) : tap(p),
            } satisfies PhoneGoods;
          })}
        />
      )}
      {!counter && !pick.on && (
        <ActionRow icon="user" onClick={onCounter}>
          {tr("inventory.set_counter")}
        </ActionRow>
      )}
      {counter && current && !pick.on && (
        <ActionRow icon="barcode" onClick={() => setInPlace(true)}>
          {tr("inventory.go_on", { place: current.location_code })}
        </ActionRow>
      )}
      {counter && !current && doc.places.length === 0 && (
        <EmptyPart
          title={tr("inventory.no_places_yet")}
          text={tr("inventory.no_places_hint")}
          icon={phone?.scan ? "barcode" : "plusBold"}
          action={tr(phone?.scan ? "inventory.scan_place" : "inventory.pick_from_list")}
          onClick={phone?.scan ?? (() => setChoosing(true))}
        />
      )}
      {counter && !pick.on && (
        <p className="uk-inv-who">
          {tr("inventory.guide_counts", { name: counter.name })}
          <Button variant="text" onClick={onCounter}>
            {tr("inventory.other_counts")}
          </Button>
        </p>
      )}
      {Bar && pick.on && <Bar doc items={[{ icon: "share", label: tr("kit.share"), disabled: !pick.on.length, title: tr("inventory.pick_places_first"), onClick: () => onShare(doc.places.filter((p) => pick.has(p.location_id)).map((p) => p.code)) }, { icon: "trash", label: tr("inventory.clear"), short: tr("inventory.clear"), danger: true, disabled: !pick.on.length, title: tr("inventory.pick_places_first"), onClick: () => setClearing(pick.on) }]} />}
      {clearing && (
        <ConfirmDialog
          title={clearing.length === 1 ? tr("inventory.clear_one", { place: doc.places.find((p) => p.location_id === clearing[0])?.code ?? "" }) : tr("inventory.clear_many", { places: placesCount(clearing.length) })}
          text={tr("inventory.clear_text")}
          okLabel={tr("inventory.clear")}
          pin={false}
          onConfirm={async () => {
            await run("clear", { places: clearing }, tr("inventory.cleared"));
            setClearing(null);
            pick.stop();
          }}
          onClose={() => setClearing(null)}
        />
      )}
      {Bar && !pick.on && (
        <Bar
          doc
          items={[
            ...scan,
            ...(counter && !current && !full ? [{ icon: "plusBold" as const, label: tr("inventory.pick_from_list"), onClick: () => setChoosing(true) }] : []),
            ...tools,
            ...(finishes ? [{ icon: "forward" as const, label: tr("inventory.finish"), main: true, disabled: doc.places_done === 0 || (full && left > 0), title: full && left > 0 ? tr("inventory.places_left", { n: left }) : tr("inventory.count_first"), onClick: onFinish }] : []),
          ]}
        />
      )}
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
      {inPlace && current && <PlacePage key={current.location_id} env={env} place={current} units={units} messages={messages} scan={scan} run={run} onClear={() => setClearing([current.location_id])} onClose={leavePlace} />}
    </>
  );
}

function PlacePage({ env, place, units, messages, scan, run, onClear, onClose }: { env: StockEnv; place: NonNullable<InventoryView["current"]>; units: Units; messages: ReactNode; scan: MoreItem[]; run: RunStep; onClear: () => void; onClose: () => void }) {
  const phone = usePhone();
  const Goods = phone?.Goods;
  const [find, setFind] = useState(false);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<InventoryFound[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [undo, setUndo] = useState<InventoryLine[] | null>(null);
  // «−» и «+» не двигают строки под пальцем: новый размер встаёт первым, остальные — на своих местах.
  const order = useRef<string[]>([]);
  const fresh = place.lines.map((l) => l.sku_id).filter((id) => !order.current.includes(id));
  if (fresh.length) order.current = [...fresh, ...order.current];
  const lines = [...place.lines].sort((a, b) => order.current.indexOf(a.sku_id) - order.current.indexOf(b.sku_id));
  const pick = useRowPick(lines.map((l) => l.sku_id));
  const qty = unitsText(units, place.qty);
  useEffect(() => {
    const text = q.trim();
    if (!text) return setFound(null);
    let live = true;
    const t = window.setTimeout(() => {
      api.inventoryGoods(env.session, text).then(
        (x) => live && (setFound(x), setError(null)),
        (e: unknown) => live && setError(errorText(env, e, tr("search.failed"))),
      );
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `env` — новый объект при каждой отрисовке
  }, [q, env.session]);
  useEffect(() => {
    if (!undo) return;
    const t = window.setTimeout(() => setUndo(null), 10_000);
    return () => window.clearTimeout(t);
  }, [undo]);
  const close = () => {
    setFind(false);
    setQ("");
  };
  const add = (sku_id: string, n: number) => void run("add", { sku_id, qty: n }, "");
  const drop = async (keys: string[]) => {
    const lines = place.lines.filter((l) => keys.includes(l.sku_id));
    pick.stop();
    const gone = await Promise.all(lines.map((l) => run("remove", { sku_id: l.sku_id }, "")));
    // «Вернуть» — только то, что действительно удалилось.
    const back = lines.filter((_, i) => gone[i]);
    if (back.length) setUndo(back);
  };
  const less = (l: InventoryLine) => {
    if (l.qty === 1) return void drop([l.sku_id]);
    void run("remove", { sku_id: l.sku_id, qty: 1 }, "");
  };
  const here = (sku: string) => place.lines.find((l) => l.sku_id === sku)?.qty ?? 0;
  const dock: MoreItem[] = pick.on
    ? [{ icon: "trash", label: tr("common.delete"), danger: true, disabled: !pick.on.length, title: tr("stock.pick_first"), onClick: () => void drop(pick.on ?? []) }]
    : [
        { icon: "search", label: tr("stock.find_goods"), on: find, onClick: () => (find ? close() : setFind(true)) },
        ...scan,
        ...(place.lines.length > 0 && !find ? [{ icon: "trash" as const, label: tr("inventory.clear_place"), short: tr("inventory.clear"), danger: true, onClick: onClear }] : []),
      ];
  return (
    <FormPanel
      doc
      place="page"
      step={!pick.on}
      saved
      title={pick.on ? tr("kit.selected_count", { selected: pick.on.length }) : tr("inventory.place_named", { place: place.location_code })}
      subtitle={pick.on ? undefined : qty || tr("inventory.nothing_yet")}
      onClose={onClose}
      onCancel={pick.on ? pick.stop : find ? close : undefined}
      error={error}
      dockStart={dock}
      primary={pick.on ? undefined : find ? { label: tr("common.done"), onClick: close } : { label: place.lines.length ? tr("inventory.place_done", { qty }) : tr("inventory.place_empty"), onClick: () => void run("done") }}
    >
      {find ? (
        <div className="uk-gp" data-no-dirty>
          <FindField label={tr("inventory.find_no_barcode")} value={q} onChange={setQ} onScan={phone?.scan} />
          {found?.length === 0 && <p className="uk-gp__none">{tr("kit.nothing_found")}</p>}
          {Goods && found && <Goods rows={found.map((p) => ({ key: p.sku_id, title: goodsName(p), sub: p.article, value: "", photo: null, tag: here(p.sku_id) ? tr("inventory.here_n", { n: here(p.sku_id) }) : undefined, tone: "ok", onClick: () => add(p.sku_id, 1) }))} />}
        </div>
      ) : (
        <>
          {messages}
          {undo && (
            <div className="uk-undo" role="status">
              <span>{tr("stock.dropped")}</span>
              <Button
                variant="text"
                onClick={() => {
                  for (const l of undo) add(l.sku_id, l.qty);
                  setUndo(null);
                }}
              >
                {tr("common.revert")}
              </Button>
            </div>
          )}
          {place.also_in !== null && <Banner kind="warn">{tr("inventory.also_counted", { place: place.location_code, n: noText(place.also_in) })}</Banner>}
          {place.lines.length === 0 || !Goods ? (
            <p className="uk-gp__none">{tr("inventory.scan_here")}</p>
          ) : (
            <>
              {pick.on ? <PickAll on={pick.all} label={tr(pick.all ? "stock.pick_none" : "stock.pick_all")} count={String(place.lines.length)} onClick={pick.toggleAll} /> : <PickHead text={countGoods(place.lines.length)} onPick={() => pick.start()} />}
              <Goods
                label={tr("inventory.place_goods", { place: place.location_code })}
                rows={lines.map((l) => ({
                  key: l.sku_id,
                  title: goodsName(l),
                  sub: [l.article, l.manual && tr("pages.manual")].filter(Boolean).join(" · "),
                  value: "",
                  photo: null,
                  fresh: l.sku_id === place.last_sku,
                  picked: pick.on ? pick.has(l.sku_id) : undefined,
                  left: [{ key: "pick", label: tr("kit.choose_rows"), icon: "readAll", tone: "main", run: () => pick.start(l.sku_id) }],
                  right: [{ key: "drop", label: tr("common.delete"), icon: "trash", tone: "bad", run: () => void drop([l.sku_id]) }],
                  onHold: () => pick.start(l.sku_id),
                  onClick: pick.on ? () => pick.toggle(l.sku_id) : undefined,
                  control: pick.on ? undefined : <CountStepper label={goodsName(l)} qty={l.qty} removeLabel={tr("inventory.remove_line", { goods: goodsName(l) })} onLess={() => less(l)} onMore={() => add(l.sku_id, 1)} />,
                }))}
              />
            </>
          )}
        </>
      )}
    </FormPanel>
  );
}
