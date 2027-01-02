import { useCallback, useEffect, useRef, useState } from "react";
import {
  Banner,
  EmptyPart,
  ColumnsMenu,
  ConfirmDialog,
  DataTable,
  DocActions,
  DocHeader,
  DocSection,
  DocumentScreen,
  ErrorBanner,
  ScreenLoading,
  Skeleton,
  formatMoney,
  StatusPill,
  StepNav,
  ToolButton,
  usePhone,
  useScanner,
  type Column,
  type ConfirmBy,
  type MoreItem,
} from "@retail/ui-kit";
import { api, RequestError, type HistoryEntry, type InventoryPlace, type InventoryStep, type InventoryView } from "../../../api/client";
import { useCrumbs } from "../../../app/crumbs";
import { noText } from "../../../app/docNumber";
import { replaceHash } from "../../../app/nav";
import { showNotice } from "../../../app/notice";
import { tr } from "../../../i18n";
import { PrintExport } from "../../print/PrintExport";
import { docParts } from "../../print/model";
import { can, errorText, type StockEnv } from "../env";
import { stockHref, unitsText } from "../kinds";
import { ACTION_TEXT, CONFIRM_TEXT, shortDateTime, useStoredView } from "../receipt/ReceiptDoc";
import { CountPhone, InventoryTabs } from "./CountPhone";
import { CountStep, type RunStep } from "./CountStep";
import { Handovers } from "./Handovers";
import { NoPlaces, useNoPlaces } from "./NoPlaces";
import { ReportStep } from "./ReportStep";
import { ReviewStep } from "./ReviewStep";
import { StartBlocked, useStartBlock } from "./StartBlocked";
import { ForceStart, StartConfirm, registersOffline } from "./StartConfirm";
import { useStopSales } from "./useStopSales";
import { inventoryForms, type InventoryPart, type InventorySheets } from "./forms";
import { AlsoHere } from "../AlsoHere";
import { STATUS_PILL, STATUS_TEXT, confirmation, countNote, diffKey, goodsName, metaText, rowStatus, useUnits } from "./text";
import { ActionConfirm } from "../../../app/security";

/**
 * «Инвентаризация № 8» (макеты InventoryDoc, InventoryReport; ADR-0052): шаги «Счёт по местам → Сверка → Отчёт».
 * Шаг — это статус документа на сервере: завершить счёт и вернуться к нему может тот, кто проводит. Считать можно
 * вдвоём на разных компьютерах, поэтому во время счёта документ обновляется сам.
 */
const REFRESH_MS = 10_000;
const BADGE = /^B[0-9A-Z]{11}$/;

type Window = "counter" | "start" | "cancel" | "post" | "delete";

export function InventoryDoc({ env, id }: { env: StockEnv; id: string }) {
  const { session } = env;
  const phone = usePhone();
  const units = useUnits(session);
  const [doc, setDoc] = useState<InventoryView | null>(null);
  const decides = doc?.decides ?? false;
  const seeCost = decides && can(env, "stock.products.view_cost");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryEntry[] | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Window | null>(null);
  // Касса передала не все продажи: владелец проводит без неё вторым окном.
  const [unsent, setUnsent] = useState<string | null>(null);
  const stops = useStopSales(session);
  const [release, setRelease] = useState<InventoryPlace | null>(null);
  /** Телефон: «Сверка», пока счёт не завершён. */
  const [early, setEarly] = useState(false);
  const [manual, setManual] = useState(false);
  const [sheets, setSheets] = useState<InventorySheets | null>(null);
  /** Отмеченные места или расхождения: печать и отправка — только по ним. */
  const [only, setOnly] = useState<InventoryPart | null>(null);
  const envRef = useRef(env);
  envRef.current = env;
  const unitsRef = useRef(units);
  unitsRef.current = units;
  const docRef = useRef<InventoryView | null>(null);
  // Сканер быстрее сервера: шаги уходят по очереди, и каждый сравнивается с ответом на предыдущий.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const waiting = useRef(0);

  const adopt = useCallback((d: InventoryView) => {
    docRef.current = d;
    setDoc(d);
  }, []);
  const loadHistory = useCallback(async () => {
    try {
      setHistory(await api.history(session, id));
    } catch {
      setHistory([]);
    }
  }, [session, id]);
  const load = useCallback(async () => {
    setLoadError(null);
    try {
      adopt(await api.inventory(session, id));
      void loadHistory();
    } catch (e) {
      // Документа нет (удалён черновик, «Вперёд» на него) — список вместо «не найден».
      if (e instanceof RequestError && e.status === 404) replaceHash(stockHref("inventory"));
      else {
        const t = errorText(envRef.current, e, tr("inventory.load_failed"));
        if (t) setLoadError(t);
      }
    }
  }, [session, id, adopt, loadHistory]);
  useEffect(() => {
    void load();
  }, [load]);

  // Провели — экран начинается с итога и «На проверке», а не с места, где нажали кнопку (замечание 1133).
  const was = useRef(doc?.status);
  useEffect(() => {
    if (was.current && was.current !== "posted" && doc?.status === "posted") document.querySelector(".uk-frame__main")?.scrollTo({ top: 0 });
    was.current = doc?.status;
  }, [doc?.status]);

  // Второй человек считает на своём компьютере — его места видны и здесь.
  const counting = doc?.status === "counting";
  const noPlaces = useNoPlaces(session, doc?.status === "draft");
  // Узнаём при нажатии «Начать счёт»: за время работы с черновиком всё могло измениться.
  const block = useStartBlock(session, doc?.kind ?? "partial", id, dialog === "start");
  useEffect(() => {
    if (!counting) return;
    const t = window.setInterval(() => {
      if (waiting.current) return;
      api
        .inventory(session, id)
        .then((d) => {
          if (!waiting.current) adopt(d);
        })
        .catch(() => undefined);
    }, REFRESH_MS);
    return () => window.clearInterval(t);
  }, [counting, session, id, adopt]);

  useEffect(() => {
    if (!note) return;
    const t = window.setTimeout(() => setNote(null), 4000);
    return () => window.clearTimeout(t);
  }, [note]);

  const run: RunStep = useCallback(
    (step, body = {}, say) => {
      waiting.current += 1;
      const p = queue.current.then(async () => {
        const old = docRef.current;
        try {
          const next = await api.inventoryStep(session, id, step, body);
          adopt(next);
          setFail(null);
          setNote(say ?? (old && countNote(unitsRef.current, old, next)));
          if (next.status !== old?.status) void loadHistory();
          return true;
        } catch (e) {
          setNote(null);
          setFail(errorText(envRef.current, e, tr("inventory.step_failed")));
          // Документ или место изменили на другом компьютере — показать, как сейчас.
          if (e instanceof RequestError && e.status === 409)
            await api
              .inventory(session, id)
              .then(adopt)
              .catch(() => undefined);
          return false;
        } finally {
          waiting.current -= 1;
        }
      });
      queue.current = p;
      return p;
    },
    [session, id, adopt, loadHistory],
  );

  /** Шаг с бейджем или PIN-кодом: ошибку показывает окно и остаётся открытым. */
  const confirmed = (step: InventoryStep, say?: string, body: object = {}) => (by: ConfirmBy) => confirmStep(step, { ...body, confirmation: confirmation(by) }, say);
  const confirmStep = async (step: InventoryStep, body: unknown, say?: string) => {
    await queue.current;
    const old = docRef.current;
    const next = await api.inventoryStep(session, id, step, body);
    adopt(next);
    setFail(null);
    setDialog(null);
    setUnsent(null);
    setRelease(null);
    setNote(say ?? (old && countNote(units, old, next)));
    void loadHistory();
  };

  const scan = (code: string) => {
    const badge = code.trim().toUpperCase();
    void (BADGE.test(badge) ? run("counter", { confirmation: { by: "badge", code: badge } }) : run("scan", { code }));
  };
  // Метка места короче штрихкода: «LA2».
  useScanner(scan, counting && !dialog && !release && !manual && !sheets, undefined, 3, fail ?? note);

  // Счёт идёт: в шапке крестик, галочка и что за инвентаризация; поиск и сканер — внизу.
  const headSub = phone?.sub;
  const running = doc?.status === "counting" || doc?.status === "review";
  useEffect(() => {
    if (!running || !headSub) return;
    headSub([STATUS_TEXT[doc?.status ?? ""], tr(doc?.kind === "full" ? "inventory.full" : "inventory.partial").toLowerCase()].join(" · "), { edits: true });
    return () => headSub(null);
  }, [running, headSub, doc?.kind, doc?.status]);

  const title = doc ? tr("inventory.title", { n: noText(doc.number) }) : tr("common.inventory");
  useCrumbs([{ label: tr("kit.stock"), href: "#/stock" }, { label: tr("common.inventory"), href: stockHref("inventory") }, { label: title }]);

  const histColumns: Column<HistoryEntry>[] = [
    { key: "at", title: tr("common.date_time"), width: 160, render: (h) => shortDateTime(h.at) },
    { key: "what", title: tr("common.action"), render: (h) => <b>{ACTION_TEXT[h.action] ?? h.action}</b> },
    { key: "who", title: tr("common.employee"), render: (h) => h.author || "—" },
    { key: "conf", hideBelow: 760, title: tr("common.confirmation"), render: (h) => CONFIRM_TEXT[h.confirmed_by] ?? h.confirmed_by },
    { key: "note", hideBelow: 600, title: tr("common.comment"), wrap: true, clamp: false, minWidth: 200, render: (h) => <span className="uk-text-soft">{h.comment || "—"}</span> },
  ];
  const [histView, setHistView] = useStoredView("inventory.history", histColumns);

  if (loadError) return <ErrorBanner message={loadError} onRetry={() => void load()} />;
  if (!doc) return <ScreenLoading label={tr("inventory.loading")} />;

  const full = doc.kind === "full";
  const { status, review } = doc;
  const open = status === "counting" || status === "review";
  const step = status === "posted" ? "report" : status === "review" ? "review" : "count";
  const left = full && doc.places_done < doc.places_total;
  const canReview = !left && doc.places_done > 0;
  const finish = () => void run("finish");
  const recount = (body: { skus: string[]; places: string[] }, say?: string) => void run("recount", body, say);

  const share = async (part: InventoryPart | null = null) => {
    setOnly(part);
    try {
      const [sheet, act] = await Promise.all([api.inventorySheet(session, id, "sheet"), decides && doc.places_done > 0 ? api.inventorySheet(session, id, "act") : null]);
      setSheets({ sheet, act });
    } catch (e) {
      setFail(errorText(env, e, tr("inventory.print_failed")));
    }
  };
  const remove = async () => {
    await api.deleteInventory(session, id);
    // Удалённый черновик не остаётся в истории переходов (замечание 21 к b1.5).
    replaceHash(stockHref("inventory"));
    showNotice(tr("inventory.deleted", { n: noText(doc.number) }));
  };

  const actions: (MoreItem & { popup?: "dialog" })[] = [
    { icon: "share", label: tr("kit.share_all"), popup: "dialog", onClick: () => void share() },
    ...(decides && open ? [{ icon: "xCircle" as const, label: tr("inventory.cancel"), danger: true, onClick: () => setDialog("cancel") }] : []),
    ...(decides && status === "draft" ? [{ icon: "trash" as const, label: tr("common.delete_draft"), danger: true, onClick: () => setDialog("delete") }] : []),
  ];
  // Проданное во время счёта не списывается: оно ждёт решения «На проверке» (ADR-0147).
  const missing = review?.rows.filter((r) => r.kind === "shortage" && !r.sold) ?? [];
  const missingQty = [...new Set(missing.map((r) => r.unit_code))].map((unit_code) => ({ unit_code, qty: missing.filter((r) => r.unit_code === unit_code).reduce((n, r) => n - r.qty_diff, 0) }));
  const missingCost = missing.reduce((n, r) => n - (r.cost_diff ?? 0), 0);
  const sold = review?.rows.filter((r) => r.sold).length ?? 0;
  const histRows = (history ?? []).map((h) => [shortDateTime(h.at), ACTION_TEXT[h.action] ?? h.action, h.author || "—", CONFIRM_TEXT[h.confirmed_by] ?? h.confirmed_by, h.comment || "—"]);

  return (
    <DocumentScreen
      header={
        // Действие из списка («Поделиться», «Отменить») выполняет шапка — ей нужно быть и тогда, когда экран не виден.
        !(phone && open && !phone.act) && <DocHeader
          title={title}
          status={<StatusPill kind={doc.reviews_open ? "warn" : (STATUS_PILL[status] ?? "info")}>{doc.reviews_open ? rowStatus(doc) : (STATUS_TEXT[status] ?? status)}</StatusPill>}
          meta={metaText(doc)}
          actions={
            <DocActions
              doc
              primary={decides && status === "draft" && <ToolButton icon="checkCircle" kind="primary" label={tr("inventory.start")} text={tr("inventory.start")} onClick={() => setDialog("start")} />}
              items={actions}
            />
          }
        />
      }
      banners={
        <>
          {(open || status === "draft") && <AlsoHere others={doc.others} />}
          {open && !phone && (
            <Banner kind={full && stops ? "warn" : "info"}>
              <strong>{tr(full ? "inventory.banner_full_strong" : "inventory.banner_partial_strong")}</strong> {tr(!full ? "inventory.banner_partial" : stops ? "inventory.banner_full" : "inventory.banner_full_sell")}
            </Banner>
          )}
          {status === "draft" && <Banner kind="info">{tr("inventory.banner_draft")}</Banner>}
          {fail && <Banner kind="error">{fail}</Banner>}
          {open && phone && decides && <InventoryTabs step={step === "review" || early ? "review" : "count"} onStep={(s) => (early ? setEarly(false) : s === "count" ? recount({ skus: [], places: [] }, tr("inventory.note_back")) : canReview ? finish() : setEarly(true))} />}
          {status !== "draft" && !phone && (
            <StepNav
              current={step}
              items={[
                { key: "count", label: tr("inventory.step_count"), disabled: status === "posted" || (status === "review" && !decides) },
                { key: "review", label: tr("inventory.review"), disabled: status === "posted" || (status === "counting" && (!decides || left || doc.places_done === 0)), hint: left && status === "counting" ? tr("inventory.places_left", { n: doc.places_total - doc.places_done }) : undefined },
                { key: "report", label: tr("inventory.report"), disabled: status !== "posted", hint: status === "posted" ? undefined : tr("inventory.after_post") },
              ]}
              onStep={(k) => {
                if (k === step) return;
                if (k === "review") finish();
                if (k === "count") recount({ skus: [], places: [] }, tr("inventory.note_back"));
              }}
            />
          )}
        </>
      }
      lines={
        <>
          {note && (
            <div className="uk-ds__toast" role="status">
              {note}
            </div>
          )}
          <>
            {status === "counting" && phone && early && (
              <>
                <phone.Bar doc items={actions} />
                <EmptyPart title={tr("inventory.not_finished")} text={tr(left ? "inventory.places_left" : "inventory.count_first", { n: doc.places_total - doc.places_done })} icon="barcode" action={tr("inventory.to_count")} onClick={() => setEarly(false)} />
              </>
            )}
            {status === "counting" && phone && !early && (
              <CountPhone
                env={env}
                doc={doc}
                units={units}
                finishes={decides}
                messages={fail && <Banner kind="error">{fail}</Banner>}
                tools={actions}
                onShare={(places) => void share({ places })}
                run={run}
                onCounter={() => setDialog("counter")}
                onFinish={finish}
                onRelease={setRelease}
              />
            )}
            {status === "counting" && !phone && <CountStep env={env} doc={doc} units={units} finishes={decides} run={run} onScan={scan} onCounter={() => setDialog("counter")} onFinish={finish} onRelease={setRelease} onManual={setManual} />}
            {status === "review" && (review ? <ReviewStep env={env} doc={doc} review={review} tools={actions} onShare={(diffs) => void share({ diffs })} run={run} onRecount={recount} onPost={() => setDialog("post")} /> : <Banner kind="info">{tr("inventory.review_by_other")}</Banner>)}
          </>
          {status === "posted" && <ReportStep env={env} doc={doc} units={units} onDecided={load} />}
          <Handovers doc={doc} units={units} />
        </>
      }
      history={
        <DocSection
          title={tr("common.history")}
          label={tr("common.history")}
          tools={
            <ColumnsMenu
              columns={histColumns.map((c, i) => ({ key: c.key, title: c.title, locked: i === 0 }))}
              order={histView.order}
              hidden={histView.hidden}
              onChange={(n) => setHistView({ ...histView, order: n.order, hidden: n.hidden })}
              onReset={() => setHistView(null)}
            />
          }
        >
          {history === null ? (
            <div className="uk-list-skeleton">
              <Skeleton />
            </div>
          ) : history.length === 0 ? (
            <div className="uk-ds__empty">{tr("common.no_records")}</div>
          ) : (
            <DataTable caption={tr("common.doc_history")} columns={histColumns} rows={history} rowKey={(h) => `${h.at}-${h.action}`} order={histView.order} hidden={histView.hidden} minWidth={480} />
          )}
        </DocSection>
      }
      after={
        <>
          {dialog === "counter" && (
            <ConfirmDialog variant="pin" title={tr("inventory.who_counts")} text={tr("inventory.who_counts_hint")} okLabel={tr("kit.confirm")} danger={false} anyone right="stock.inventory.count" person={doc.counter?.id ?? env.me.user_id} onConfirm={confirmed("counter")} onClose={() => setDialog(null)} />
          )}
          {release && (
            <ActionConfirm group="inventory"
              variant="pin"
              title={tr("inventory.release_question", { place: release.code })}
              text={tr("inventory.release_text", { name: release.by ?? "" })}
              okLabel={tr("inventory.release")}
              onConfirm={confirmed("release", tr("inventory.note_released", { place: release.code }), { location_id: release.location_id, user_id: release.by_id })}
              onClose={() => setRelease(null)}
            />
          )}
          {dialog === "start" && noPlaces && <NoPlaces env={env} onClose={() => setDialog(null)} />}
          {dialog === "start" && !noPlaces && block && <StartBlocked block={block} onClose={() => setDialog(null)} />}
          {dialog === "start" && !noPlaces && !block && (
            <StartConfirm
              full={full}
              stops={stops}
              owner={env.me.is_owner}
              start={(force, by) => confirmStep("start", { force, confirmation: by })}
              onClose={() => setDialog(null)}
            />
          )}
          {dialog === "cancel" && (
            <ActionConfirm group="inventory" title={tr("inventory.cancel_question")} text={tr("inventory.cancel_text")} okLabel={tr("inventory.cancel")} onConfirm={confirmed("cancel", tr("inventory.cancelled"))} onClose={() => setDialog(null)} />
          )}
          {dialog === "post" && review && (
            <ActionConfirm group="inventory"
              variant="pin"
              title={tr("inventory.post")}
              text={
                full && missing.length > 0 ? (
                  <>
                    {tr("inventory.missing", { what: [unitsText(units, missingQty), seeCost && missingCost ? tr("pages.for_cost", { totalCost: formatMoney(missingCost) }) : ""].filter(Boolean).join(" ") })}
                    <span className="uk-inv-missing" role="list">
                      {missing.map((r) => (
                        <span key={diffKey(r)} role="listitem">
                          {goodsName(r)} — {-r.qty_diff}
                        </span>
                      ))}
                    </span>
                    {sold > 0 && ` ${tr("inventory.post_sold", { n: sold })}`}
                  </>
                ) : (
                  [tr(!full ? "inventory.post_note_places" : sold ? "inventory.post_rest" : "inventory.post_all_found"), full && sold > 0 && tr("inventory.post_sold", { n: sold })].filter(Boolean).join(" ")
                )
              }
              okLabel={tr("kit.confirm")}
              danger={false}
              onConfirm={async (by) => {
                try {
                  await confirmed("post", tr("inventory.note_posted"))(by);
                } catch (e) {
                  if (!registersOffline(e, env.me.is_owner)) throw e;
                  setDialog(null);
                  setUnsent(e.message);
                }
              }}
              onClose={() => setDialog(null)}
            />
          )}
          {unsent && (
            <ForceStart
              message={unsent}
              text={tr("inventory.force_post_text")}
              ok={tr("inventory.force_post")}
              start={(by) => confirmStep("post", { force: true, confirmation: by }, tr("inventory.note_posted"))}
              onClose={() => setUnsent(null)}
            />
          )}
          {dialog === "delete" && (
            <ConfirmDialog title={tr("inventory.delete_question", { n: noText(doc.number) })} text={tr("inventory.delete_text")} okLabel={tr("common.delete")} pin={false} onConfirm={remove} onClose={() => setDialog(null)} />
          )}
          {sheets && (
            <PrintExport
              doc="inventory"
              session={session}
              storeName={env.me.store_name}
              title={title}
              subtitle={metaText(doc, true)}
              forms={inventoryForms(units, doc, sheets, seeCost, only)}
              parts={docParts([tr("common.date_time"), tr("common.action"), tr("common.employee"), tr("common.confirmation"), tr("common.comment")], histRows, [])}
              onError={setFail}
              onClose={() => setSheets(null)}
            />
          )}
        </>
      }
    />
  );
}
