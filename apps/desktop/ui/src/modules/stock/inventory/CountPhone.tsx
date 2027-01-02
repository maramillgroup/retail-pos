import { useEffect, useRef, useState, type ReactNode } from "react";
import { ActionRow, Banner, Button, CountStepper, FormPanel, FormTabs, ProgressBar, StateRows, StatusPill, usePhone, type MoreItem } from "@retail/ui-kit";
import { api, type InventoryFound, type InventoryLine, type InventoryPlace, type InventoryView } from "../../../api/client";
import { noText } from "../../../app/docNumber";
import { tr } from "../../../i18n";
import { errorText, type StockEnv } from "../env";
import { unitsText, type Units } from "../kinds";
import type { RunStep } from "./CountStep";
import { PlacePicker } from "./PlacePicker";
import { goodsName } from "./text";

const PLACE_PILL: Record<string, ["ok" | "info" | "warn" | "mute", string]> = {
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
  run: RunStep;
  onCounter: () => void;
  onFinish: () => void;
  onRelease: (place: InventoryPlace) => void;
}) {
  const phone = usePhone();
  const [inPlace, setInPlace] = useState(false);
  const [choosing, setChoosing] = useState(false);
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

  const tap = (p: InventoryPlace) => {
    if (p.state === "current") return () => setInPlace(true);
    if (p.state === "busy") return finishes ? () => onRelease(p) : undefined;
    return counter ? () => void run("place", { location_id: p.location_id }) : onCounter;
  };
  const scan: MoreItem[] = phone?.scan ? [{ icon: "barcode", label: tr("stock.scan"), onClick: phone.scan }] : [];
  const Bar = phone?.Bar;
  return (
    <>
      {full && (
        <div className="uk-inv-progress">
          <p>
            <span>{tr("inventory.places_done")}</span>
            <b>{tr("inventory.of", { done: doc.places_done, total: doc.places_total })}</b>
          </p>
          <ProgressBar label={tr("inventory.places")} value={doc.places_done} max={doc.places_total} />
        </div>
      )}
      {doc.places.length > 0 && (
        <StateRows
          label={tr("inventory.places")}
          rows={doc.places.map((p) => {
            const [kind, text] = PLACE_PILL[p.state] ?? ["warn", tr("inventory.tile_busy", { name: p.by ?? "" })];
            return {
              key: p.location_id,
              title: tr("inventory.place_named", { place: p.code }),
              value: unitsText(units, p.qty) || (p.state === "done" ? tr("inventory.empty_place") : ""),
              state: <StatusPill kind={kind}>{text}</StatusPill>,
              onClick: tap(p),
            };
          })}
        />
      )}
      {!counter && (
        <ActionRow icon="user" onClick={onCounter}>
          {tr("inventory.set_counter")}
        </ActionRow>
      )}
      {counter && current && (
        <ActionRow icon="barcode" onClick={() => setInPlace(true)}>
          {tr("inventory.go_on", { place: current.location_code })}
        </ActionRow>
      )}
      {counter && !current && !(full && left === 0) && (
        <>
          {phone?.scan && (
            <ActionRow icon="barcode" onClick={phone.scan}>
              {tr("inventory.scan_place")}
            </ActionRow>
          )}
          {!full && (
          <ActionRow icon="plusBold" onClick={() => setChoosing(true)}>
              {tr("inventory.pick_from_list")}
            </ActionRow>
          )}
        </>
      )}
      {counter && (
        <p className="uk-inv-who">
          {tr("inventory.guide_counts", { name: counter.name })}
          <Button variant="text" onClick={onCounter}>
            {tr("inventory.other_counts")}
          </Button>
        </p>
      )}
      {Bar && (
        <Bar
          items={[
            ...scan,
            ...tools,
            ...(finishes ? [{ icon: "forward" as const, label: tr("inventory.finish"), main: "next" as const, disabled: doc.places_done === 0 || (full && left > 0), title: full && left > 0 ? tr("inventory.places_left", { n: left }) : tr("inventory.count_first"), onClick: onFinish }] : []),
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
      {inPlace && current && <PlacePage env={env} place={current} units={units} messages={messages} scan={scan} run={run} onClose={() => setInPlace(false)} />}
    </>
  );
}

function PlacePage({ env, place, units, messages, scan, run, onClose }: { env: StockEnv; place: NonNullable<InventoryView["current"]>; units: Units; messages: ReactNode; scan: MoreItem[]; run: RunStep; onClose: () => void }) {
  const Goods = usePhone()?.Goods;
  const [find, setFind] = useState(false);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<InventoryFound[] | null>(null);
  const [error, setError] = useState<string | null>(null);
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
  const close = () => {
    setFind(false);
    setQ("");
  };
  const add = (sku_id: string, n: number) => void run("add", { sku_id, qty: n });
  const less = (l: InventoryLine) => {
    void run("remove", { sku_id: l.sku_id }, l.qty > 1 ? "" : tr("inventory.note_removed", { goods: goodsName(l) }));
    if (l.qty > 1) void run("add", { sku_id: l.sku_id, qty: l.qty - 1 }, "");
  };
  const dock: MoreItem[] = [
    { icon: "search", label: tr("stock.find_goods"), on: find, onClick: () => (find ? close() : setFind(true)) },
    ...scan,
    ...(place.lines.length > 0 && !find ? [{ icon: "undo" as const, label: tr("inventory.undo"), onClick: () => void run("undo", {}, tr("inventory.note_undone")) }] : []),
  ];
  return (
    <FormPanel
      place="page"
      title={tr("inventory.place_named", { place: place.location_code })}
      subtitle={qty || tr("inventory.nothing_yet")}
      onClose={find ? close : onClose}
      error={error}
      dockStart={dock}
      primary={find ? undefined : { label: place.lines.length ? tr("inventory.place_done", { qty }) : tr("inventory.place_empty"), onClick: () => void run("done") }}
    >
      {find ? (
        <div className="uk-gp" data-no-dirty>
          <input type="search" className="uk-gp__q" aria-label={tr("inventory.find_no_barcode")} placeholder={tr("common.search_placeholder")} value={q} autoFocus onChange={(e) => setQ(e.target.value)} />
          {found?.length === 0 && <p className="uk-gp__none">{tr("kit.nothing_found")}</p>}
          {Goods && found && (
            <Goods
              rows={found.map((p) => ({
                key: p.sku_id,
                title: goodsName(p),
                sub: p.article,
                value: "",
                photo: null,
                onClick: () => {
                  close();
                  add(p.sku_id, 1);
                },
              }))}
            />
          )}
        </div>
      ) : (
        <>
          {messages}
          {place.also_in !== null && <Banner kind="warn">{tr("inventory.also_counted", { place: place.location_code, n: noText(place.also_in) })}</Banner>}
          {place.lines.length === 0 ? (
            <p className="uk-gp__none">{tr("inventory.scan_here")}</p>
          ) : (
            <ul className="uk-inv-lines" aria-label={tr("inventory.place_goods", { place: place.location_code })}>
              {place.lines.map((l) => (
                <li key={l.sku_id} data-on={l.sku_id === place.last_sku || undefined}>
                  <span>
                    <b>{goodsName(l)}</b>
                    <small>{[l.article, l.manual && tr("pages.manual")].filter(Boolean).join(" · ")}</small>
                  </span>
                  <CountStepper label={goodsName(l)} qty={l.qty} removeLabel={tr("inventory.remove_line", { goods: goodsName(l) })} onLess={() => less(l)} onMore={() => add(l.sku_id, 1)} />
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </FormPanel>
  );
}
