import { useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon, type MoreItem } from "@retail/ui-kit";
import type { DocStepRow, DocSteps } from "@desktop/modules/stock/docSteps";
import { HeadSlot } from "../app/DesktopScreen";
import { useEnv } from "../app/env";
import { PhotosShown, usePhotos } from "../app/photos";
import { tr } from "../i18n";
import { receiptByPhoto } from "../lists/defs";
import { CodeScanner } from "../scan/CodeScanner";
import { Bar } from "../ui/Bar";
import { ActionSheet, Block, Btn, Empty, Facts, IconBtn, Line, type ActionItem } from "../ui/parts";
import { Row, RowBody, Swipe } from "../ui/Row";
import { historyRow } from "./history";

type Step = "head" | "goods" | "check";
const ORDER: Step[] = ["head", "goods", "check"];

/**
 * Черновик приёмки, списания и переоценки: три шага, инструменты внизу, на третьем шаге — зелёная галочка в шапке
 * (ADR-0127). Правила и расчёты — экрана компьютера (`DocSteps`).
 */
export function DocStepsScreen(d: DocSteps) {
  const slot = useContext(HeadSlot);
  const env = useEnv();
  const [step, setStep] = useState<Step>(d.editable && d.rows.length === 0 ? "head" : "goods");
  const [open, setOpen] = useState<"scan" | "add" | null>(null);
  /** Дальше не пустило: незаполненное — красным. */
  const [missed, setMissed] = useState(false);
  const head = useRef<HTMLDivElement>(null);
  const { busy } = d;
  // Код нашёлся — открыта панель товара: камера не нужна.
  useEffect(() => {
    if (busy) setOpen(null);
  }, [busy]);
  const [photos] = usePhotos(d.kind);
  const none = d.rows.length === 0;
  const goods = tr("m.step_goods");
  const names: Record<Step, string> = { head: d.headStep, goods, check: tr("m.step_check") };
  const done: Record<Step, boolean> = { head: step !== "head", goods: !none, check: false };

  const to = (next: Step) => {
    if (d.editable && step === "head" && next !== "head") {
      const wrong = head.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
      if (wrong) {
        wrong.focus();
        return env.toast(tr("m.fix_field"));
      }
    }
    if (d.editable && next === "check" && none) {
      setMissed(true);
      return setStep("goods");
    }
    setMissed(false);
    setStep(next);
  };
  const post = () => {
    if (!d.post) return;
    if (d.post.blocked === null) return d.post.onClick();
    setMissed(true);
    env.toast(d.post.blocked);
    setStep("goods");
  };

  const drop = d.menu.find((m) => m.icon === "trash");
  const excel = d.menu.find((m) => m.icon === "file" && m.href);
  const ways: ActionItem[] = [
    { key: "one", label: tr("common.add_product"), icon: "plusBold", run: d.onAdd },
    ...(excel ? [{ key: "excel", label: excel.label, icon: "file" as const, run: () => (window.location.hash = excel.href ?? "") }] : []),
    ...(d.kind === "receipts" && env.can("ai.chat") ? [{ key: "photo", label: tr("m.add_by_photo"), icon: "photo" as const, run: () => void receiptByPhoto(env) }] : []),
  ];
  const off = step !== "goods";
  const title = off ? tr("m.on_goods_step") : undefined;
  const tools: MoreItem[] = [
    { icon: "barcode", label: tr("m.scanner"), disabled: off, title, onClick: () => setOpen("scan") },
    { icon: "plusBold", label: tr("common.add_product"), short: tr("m.add"), disabled: off, title, onClick: () => (ways.length > 1 ? setOpen("add") : d.onAdd()) },
    ...(drop ? [{ ...drop, danger: true }] : []),
  ];
  return (
    <PhotosShown.Provider value={photos}>
      <div className="m-steps">
        {slot && step === "check" && d.post && createPortal(<IconBtn icon="check" ok label={tr("common.post")} onClick={post} />, slot)}
        <nav className="m-stepper" aria-label={tr("m.steps")}>
          {ORDER.map((k, i) => (
            <button key={k} type="button" aria-current={k === step ? "step" : undefined} onClick={() => to(k)}>
              <small>
                {tr("m.step_n", { n: i + 1 })}
                {done[k] && <Icon name="check" size={14} strokeWidth={2.5} />}
              </small>
              {names[k]}
            </button>
          ))}
        </nav>
        <div className="m-steps__msg">
          {d.banners}
          {d.note && <p role="status">{d.note}</p>}
          {d.undo}
        </div>
        {step === "head" && <div ref={head}>{d.head ? <Block>{d.head}</Block> : <Block><p className="m-note">{d.summary}</p></Block>}</div>}
        {step === "goods" &&
          (none ? (
            <Empty icon="stock" bad={missed} title={tr(missed ? "common.add_one_product" : "m.no_goods")} text={d.editable ? tr("m.no_goods_hint") : undefined} />
          ) : (
            <div className="m-rows" data-wrap>
              {d.rows.map((r) => (
                <Goods key={r.key} row={r} />
              ))}
              <Totals items={d.totals} />
            </div>
          ))}
        {step === "check" && (
          <>
            <Block>
              <Facts items={[{ label: d.headStep, value: d.summary, onOpen: () => to("head") }, { label: goods, value: String(d.rows.length), onOpen: () => to("goods") }, ...d.totals]} />
              {d.post && !d.post.blocked && <p className="m-note">{tr("m.post_hint")}</p>}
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
        {d.editable && <Bar items={tools} />}
        {open === "scan" && <CodeScanner title={tr("m.scan_to_doc")} many hint={d.note ?? tr("m.scan_each_doc")} tray={<Btn kind="main" onClick={() => setOpen(null)}>{tr("m.scan_done")}</Btn>} onCode={d.onCode} onClose={() => setOpen(null)} />}
        {open === "add" && <ActionSheet title={tr("m.add")} actions={ways} onClose={() => setOpen((o) => (o === "add" ? null : o))} />}
        {d.after}
      </div>
    </PhotosShown.Provider>
  );
}

/** Нажать — изменить количество и цену, сдвинуть влево — убрать. */
function Goods({ row }: { row: DocStepRow }) {
  return (
    <Swipe label={[row.title, row.sizes, row.sub, row.value, row.warn].filter(Boolean).join(", ")} right={row.onRemove ? [{ key: "remove", label: tr("m.remove"), icon: "trash", tone: "bad", run: row.onRemove }] : []} onTap={row.onOpen}>
      <RowBody row={{ title: row.title, sub: [row.sizes, row.sub].filter(Boolean).join(" · "), value: row.value, photo: row.photo, tag: row.warn ? { text: row.warn, tone: "bad" } : undefined }} />
    </Swipe>
  );
}

/** Итог — последней строкой под товарами. */
function Totals({ items }: { items: DocSteps["totals"] }) {
  return (
    <div className="m-steps__total">
      {items.map((t) => (
        <Line key={t.label} title={t.label} value={t.value} />
      ))}
    </div>
  );
}
