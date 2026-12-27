import { useContext, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { DocMenuItem, DocStepRow, DocSteps } from "@desktop/modules/stock/docSteps";
import { PhotosShown, usePhotos } from "../app/photos";
import { HeadSlot } from "../app/DesktopScreen";
import { tr } from "../i18n";
import { CodeScanner } from "../scan/CodeScanner";
import { ActionSheet, Block, Btn, Chips, Empty, Facts, IconBtn, Line, type ActionItem } from "../ui/parts";
import { Row, RowBody, Swipe, type SwipeAction } from "../ui/Row";
import { historyRow } from "./history";

type Step = "head" | "goods" | "check" | "history";

/**
 * Черновик приёмки, списания и переоценки: один шаг на экране, значки — в шапке, итог — последней строкой. Правила и
 * расчёты — экрана компьютера (`DocSteps`).
 */
export function DocStepsScreen(d: DocSteps) {
  const slot = useContext(HeadSlot);
  const [step, setStep] = useState<Step>(d.editable && d.rows.length === 0 ? "head" : "goods");
  const [open, setOpen] = useState<"scan" | "menu" | DocStepRow | null>(null);
  const { busy } = d;
  // Код нашёлся — открыта панель товара: камера не нужна.
  useEffect(() => {
    if (busy) setOpen(null);
  }, [busy]);
  const steps: { key: Step; label: string }[] = [
    { key: "head", label: d.headStep },
    { key: "goods", label: tr("m.step_goods") },
    { key: "check", label: tr("m.step_check") },
    { key: "history", label: tr("common.history") },
  ];
  const [photos, photoItem] = usePhotos(d.kind);
  const menu = [...(step === "goods" && d.rows.length > 0 ? photoItem : []), ...d.menu.filter((m) => !m.disabled).map(action)];
  // Товар добавляют только на шаге «Товары»: в «Накладной» и «Проверке» ни «+», ни сканера нет (замечание 843).
  const adding = d.editable && step === "goods";
  const next = (to: Step, label: string) => (
    <div className="m-steps__next">
      <Btn onClick={() => setStep(to)}>{tr("m.step_next", { step: label })}</Btn>
    </div>
  );
  const blocked = d.post?.blocked ?? null;
  return (
    <PhotosShown.Provider value={photos}>
      <div className="m-steps">
        {slot &&
          createPortal(
            <>
              {adding && <IconBtn icon="barcode" label={tr("m.scan")} onClick={() => setOpen("scan")} />}
              {menu.length > 0 && <IconBtn icon="more" label={tr("m.actions")} onClick={() => setOpen("menu")} />}
              {adding && <IconBtn icon="plus" label={tr("common.add_product")} accent onClick={d.onAdd} />}
            </>,
            slot,
          )}
        <Chips label={tr("m.steps")} items={steps} current={step} onPick={(k) => setStep(k as Step)} />
        <div className="m-steps__msg">
          {d.banners}
          {d.note && <p role="status">{d.note}</p>}
          {d.undo}
        </div>
        {step === "head" && (d.head ? <Block>{d.head}</Block> : <Block><p className="m-note">{d.summary}</p></Block>)}
        {step === "head" && d.editable && next("goods", tr("m.step_goods"))}
        {step === "goods" &&
          (d.rows.length === 0 ? (
            <Empty icon="stock" title={tr("m.no_goods")} text={d.editable ? tr("m.no_goods_hint") : undefined} />
          ) : (
            <div className="m-rows" data-wrap>
              {d.rows.map((r) => (
                <Goods key={r.key} row={r} onActions={() => setOpen(r)} />
              ))}
              <Totals items={d.totals} />
              {d.editable && next("check", tr("m.step_check"))}
            </div>
          ))}
        {step === "check" && (
          <>
            <Block>
              <Facts items={[{ label: d.headStep, value: d.summary, onOpen: () => setStep("head") }, ...d.totals]} />
            </Block>
            {d.rows.some((r) => r.warn) && (
              <div className="m-rows m-gap">
                {d.rows.filter((r) => r.warn).map((r) => (
                  <Goods key={r.key} row={r} onActions={() => setOpen(r)} />
                ))}
              </div>
            )}
            {d.post && (
              <Block>
                {blocked && <p className="m-note">{blocked}</p>}
                <Btn kind="main" disabled={blocked !== null} onClick={d.post.onClick}>
                  {tr("common.post")}
                </Btn>
              </Block>
            )}
          </>
        )}
        {step === "history" && (
          <div className="m-rows" data-wrap>
            {(d.history ?? []).map((h, i) => (
              <Row key={`${h.at}${i}`} row={historyRow(h)} />
            ))}
          </div>
        )}
        {d.saved && step !== "history" && (
          <p className="m-steps__saved" role="status">
            {d.saved}
          </p>
        )}
        {open === "scan" && <CodeScanner title={tr("m.scan_to_doc")} many hint={d.note ?? tr("m.scan_each_doc")} tray={<Btn kind="main" onClick={() => setOpen(null)}>{tr("m.scan_done")}</Btn>} onCode={d.onCode} onClose={() => setOpen(null)} />}
        {open === "menu" && <ActionSheet title={tr("m.actions")} actions={menu} onClose={() => setOpen(null)} />}
        {open !== null && typeof open === "object" && (
          <ActionSheet
            title={open.title}
            sub={open.sizes}
            actions={[
              { key: "open", label: tr("common.edit"), icon: "pencil", run: open.onOpen },
              ...(open.onRemove ? [{ key: "remove", label: tr("m.remove"), icon: "trash" as const, danger: true, run: open.onRemove }] : []),
            ]}
            onClose={() => setOpen(null)}
          />
        )}
        {d.after}
      </div>
    </PhotosShown.Provider>
  );
}

const action = (m: DocMenuItem): ActionItem => ({
  key: m.label,
  label: m.label,
  icon: m.icon,
  danger: m.danger,
  run: () => (m.href ? (window.location.hash = m.href) : m.onClick?.()),
});

function Goods({ row, onActions }: { row: DocStepRow; onActions: () => void }) {
  const right: SwipeAction[] = row.onRemove
    ? [
        { key: "actions", label: tr("m.actions"), icon: "more", run: onActions },
        { key: "remove", label: tr("m.remove"), icon: "trash", tone: "bad", run: row.onRemove },
      ]
    : [];
  return (
    <Swipe label={[row.title, row.sizes, row.sub, row.value, row.warn].filter(Boolean).join(", ")} right={right} onTap={row.onOpen}>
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
