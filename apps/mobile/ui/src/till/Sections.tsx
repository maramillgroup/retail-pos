import { useCallback, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon, PosButton, PosFrameContext, PosModal, formatMoney, type IconName } from "@retail/ui-kit";
import { api, type CheckSummary, type CheckView, type ShiftReport } from "@desktop/api/client";
import { noHas, typedNo } from "@desktop/app/docNumber";
import { mayStart } from "@desktop/app/security";
import { DutyButton } from "@desktop/modules/duty/DutyButton";
import { checkNo } from "@desktop/modules/pos/CheckTape";
import { DropHeld, type SaleProps, type SaleState } from "@desktop/modules/pos/PosSection";
import { errText } from "@desktop/modules/pos/env";
import { hhmm } from "@desktop/modules/pos/time";
import { useEnv } from "../app/env";
import { useBackLayer } from "../app/nav";
import { tr } from "../i18n";
import { shareCheck } from "../lists/actions";
import type { SwipeAction } from "../ui/Row";
import { Btn, Empty, Facts, Failed, IconBtn, Line, Loading, Switch } from "../ui/parts";
import { ByDay, CheckGoods, CheckLine } from "./rows";

type Part = SaleProps & { s: SaleState };

/** Раскрытое и вопросы не прячутся за нижней кнопкой. */
export const intoView = (el: HTMLElement | null) => el?.scrollIntoView({ block: "nearest" });

/** Чек по номеру или строке: открыть возврат или сам чек. */
export function useChecks({ env, s }: Part) {
  const phone = useEnv();
  const say = (e: unknown, text: string) => {
    const t = errText(env, e, text);
    if (t) s.setNotice({ kind: "error", text: t, until: "action" });
  };
  const back = (id: string) =>
    void api
      .posCheck(env.session, id)
      .then((check) => s.setModal({ kind: "return", check }))
      .catch((e: unknown) => say(e, tr("pos.check_open_failed")));
  const open = (id: string) => s.setModal({ kind: "check", id, back: false });
  /** Штрихкод чека; `ret` — сразу его возврат. */
  const byCode = (code: string, ret: boolean) =>
    void api
      .checkByCode(env.session, code)
      .then((c) => (ret && c.kind === "sale" ? s.setModal({ kind: "return", check: c }) : open(c.id)))
      .catch((e: unknown) => say(e, tr("pos.check_by_code_not_found", { code })));
  const share: (c: CheckSummary) => SwipeAction[] = (c) => [{ key: "share", label: tr("kit.share"), icon: "share", tone: "main", run: () => void shareCheck(phone, c.id) }];
  const may = s.stopped === null && mayStart(env.me, "return");
  const undo: (c: CheckSummary) => SwipeAction[] = (c) => (may && c.returnable ? [{ key: "return", label: tr("common.return"), icon: "undo", tone: "bad", run: () => back(c.id) }] : []);
  return { back, open, byCode, share, undo, may };
}

/** «Возврат»: последние чеки продажи и поиск по номеру или телефону покупателя. Нажатие — сразу возврат. */
export function ReturnSection({ q, ...p }: Part & { q: string }) {
  const { env, pos } = p;
  const { back, open, share, undo, may } = useChecks(p);
  const [list, setList] = useState<CheckSummary[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const text = q.trim();
  const byPhone = env.me.permissions.includes("pos.customer.find");
  useEffect(() => {
    let live = true;
    const t = window.setTimeout(
      () => {
        const no = typedNo(text);
        // Набраны цифры: это и начало номера чека, и конец телефона.
        const tail = byPhone && text.replace(/\D/g, "").length >= 4 ? text : null;
        const ask = [...(no !== null || !text ? [{ number: no, date: null, phone: null }] : []), ...(tail ? [{ number: null, date: null, phone: tail }] : [])];
        Promise.all(ask.map((a) => api.searchChecks(env.session, a)))
          .then((all) => {
            if (!live) return;
            const seen = new Set<string>();
            setErr(null);
            setList(all.flat().filter((c) => !seen.has(c.id) && seen.add(c.id)));
          })
          .catch((e: unknown) => live && setErr(errText(env, e, tr("pos.check_find_failed"))));
      },
      text ? 200 : 0,
    );
    return () => {
      live = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, byPhone, env.session, pos, again]);
  if (err) return <Failed text={err} onRetry={() => setAgain((n) => n + 1)} />;
  if (!list) return <Loading />;
  // Возвращённые целиком видны, только когда их ищут.
  const rows = list.filter((c) => c.returnable || text).slice(0, 40);
  if (rows.length === 0) return <Empty title={tr("pos.no_checks_found")} />;
  return (
    <ByDay list={rows}>
      {(c) => <CheckLine key={c.id} check={c} tag={c.returnable ? undefined : tr("m.till_returned")} left={share(c)} right={undo(c)} onOpen={() => (may && c.returnable ? back(c.id) : open(c.id))} />}
    </ByDay>
  );
}

/** «Чеки»: итоги и чеки этой смены. */
export function ChecksSection({ q, ...p }: Part & { q: string }) {
  const { env, pos } = p;
  const { open, share, undo } = useChecks(p);
  const [list, setList] = useState<CheckSummary[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    api.shiftChecks(env.session).then(
      (l) => {
        setErr(null);
        setList(l);
      },
      (e: unknown) => setErr(errText(env, e, tr("common.checks_load_failed"))),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [env.session]);
  useEffect(load, [load, pos]);
  if (err) return <Failed text={err} onRetry={load} />;
  if (!list) return <Loading />;
  const rows = list.filter((c) => !q.trim() || noHas(c.number, q));
  const returns = list.filter((c) => c.kind === "return").length;
  const shift = pos.shift;
  return (
    <>
      {shift && !q.trim() && (
        <section className="m-block m-sums">
          <p>
            <small>{`${tr("common.sales")} · ${shift.sales_count}`}</small>
            <b>{formatMoney(shift.sales_total)}</b>
          </p>
          <p>
            <small>{`${tr("common.returns")} · ${returns}`}</small>
            <b>{shift.returns_total > 0 ? `−${formatMoney(shift.returns_total)}` : formatMoney(0)}</b>
          </p>
        </section>
      )}
      {rows.length === 0 ? <Empty title={tr(list.length ? "pos.check_no_not_found" : "pos.no_shift_checks")} /> : <ByDay list={rows}>{(c) => <CheckLine key={c.id} check={c} left={share(c)} right={undo(c)} onOpen={() => open(c.id)} />}</ByDay>}
    </>
  );
}

/** «Отложенные»: вправо — продолжить, влево — удалить; нажатие открывает чек с теми же действиями. */
export function HeldSection({ photos, onResumed, ...p }: Part & { photos: boolean; onResumed: () => void }) {
  const { env, s } = p;
  const [open, setOpen] = useState<CheckSummary | null>(null);
  // Отложенные и с других устройств (ADR-0141): список обновляется, когда его открывают.
  useEffect(() => {
    void s.refresh().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const resume = (h: CheckSummary) => {
    setOpen(null);
    // Не открылся — причина видна здесь же, у отложенных.
    void s.resume(h).then((ok) => ok && onResumed());
  };
  if (s.held.length === 0) return <Empty icon="hold" title={tr("pos.no_held_checks")} />;
  return (
    <>
      <section aria-label={tr("pos.held_checks")}>
        {s.held.map((h) => (
          <div key={h.id}>
            <CheckLine
              check={h}
              title={`${hhmm(h.at)} · ${h.cashier}`}
              left={[{ key: "go", label: tr("pos.continue"), icon: "pos", tone: "main", run: () => resume(h) }]}
              right={[{ key: "drop", label: tr("common.delete"), icon: "trash", tone: "bad", run: () => s.setDropHeld(h) }]}
              onOpen={() => {
                s.setDropHeld(null);
                setOpen(h);
              }}
            />
            {!open && s.dropHeld?.id === h.id && (
              <div ref={intoView} className="m-inplace">
                <DropHeld env={env} sale={s} />
              </div>
            )}
          </div>
        ))}
      </section>
      {open && <HeldPage {...p} held={open} photos={photos} onResume={() => resume(open)} onClose={() => setOpen(null)} />}
    </>
  );
}

function HeldPage({ env, s, held, photos, onResume, onClose }: Part & { held: CheckSummary; photos: boolean; onResume: () => void; onClose: () => void }) {
  const [check, setCheck] = useState<CheckView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    setErr(null);
    api.posCheck(env.session, held.id).then(setCheck, (e: unknown) => setErr(errText(env, e, tr("pos.held_open_failed"))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [env.session, held.id]);
  useEffect(load, [load]);
  useBackLayer(onClose);
  return (
    <PosFrameContext.Provider value={{ kind: "page" }}>
      <PosModal title={tr("m.till_held")} onClose={onClose}>
        <p className="m-note">{[hhmm(held.at), held.cashier].join(" · ")}</p>
        {err ? <Failed text={err} onRetry={load} /> : !check ? <Loading /> : <section aria-label={tr("common.goods")}>{check.lines.map((l) => <CheckGoods key={l.id} line={l} photo={photos} />)}</section>}
        <Facts
          items={[
            { label: tr("kit.total"), value: formatMoney(held.total) },
            ...(check?.customer?.name ? [{ label: tr("sales.customer"), value: check.customer.name }] : []),
            ...(held.seller ? [{ label: tr("common.seller"), value: held.seller }] : []),
          ]}
        />
        {s.dropHeld && (
          <div ref={intoView}>
            <DropHeld env={env} sale={s} onDone={onClose} />
          </div>
        )}
        <div className="uk-rmk__actions">
          <PosButton kind="plain" onClick={() => s.setDropHeld(held)}>
            {tr("common.delete")}
          </PosButton>
          <PosButton kind="go" onClick={onResume}>
            {tr("pos.continue")}
          </PosButton>
        </div>
      </PosModal>
    </PosFrameContext.Provider>
  );
}

/** Раскрыто на месте: заголовок и «Закрыть»; «Назад» телефона сворачивает. */
function Part({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useBackLayer(onClose);
  return (
    <section className="uk-rmk__inline" aria-label={title}>
      <div className="uk-rmk__modal-head">
        <h2>{title}</h2>
        <IconBtn icon="close" label={tr("kit.close")} onClick={onClose} />
      </div>
      {children}
    </section>
  );
}

/** «Смена»: цифры отчёта на самой странице; внесение, изъятие и «На смене» раскрываются над ними. */
export function ShiftSection({ slot, setSlot, photos, onPhotos, ...p }: Part & { slot: HTMLElement | null; setSlot: (el: HTMLElement | null) => void; photos: boolean; onPhotos: () => void }) {
  const { env, pos, s } = p;
  const phone = useEnv();
  const [rep, setRep] = useState<ShiftReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    api.shiftReport(env.session).then(
      (r) => {
        setErr(null);
        setRep(r);
      },
      (e: unknown) => setErr(errText(env, e, tr("pos.shift_report_failed"))),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [env.session]);
  useEffect(load, [load, pos]);
  const v = rep?.shift;
  const op = s.modal?.kind === "cash" ? s.modal.op : undefined;
  const crew = s.modal?.kind === "crew";
  const cash = (kind: "in" | "out") => () => s.setModal(op === kind ? null : { kind: "cash", op: kind });
  return (
    <>
      <div className="m-scroll" data-part="shift">
        <div ref={setSlot} />
        {err && <Failed text={err} onRetry={load} />}
        {!rep && !err && <Loading />}
        {rep && v && (
          <>
            <section className="m-block" aria-label={tr("common.cash")}>
              <Facts
                items={[
                  { label: tr("pos.till_by_program"), value: <b className="m-big">{formatMoney(rep.cash_expected)}</b> },
                  { label: tr("m.till_start"), value: formatMoney(v.cash_start) },
                  { label: tr("pos.cash_in"), value: formatMoney(rep.cash_in) },
                  { label: tr("pos.cash_out"), value: rep.cash_out > 0 ? `−${formatMoney(rep.cash_out)}` : formatMoney(0) },
                  ...(rep.cash_adjusted ? [{ label: tr("pos.cash_fix"), value: formatMoney(rep.cash_adjusted) }] : []),
                ]}
              />
            </section>
            <section className="m-block" aria-label={tr("common.revenue")}>
              <Facts
                items={[
                  { label: tr("common.revenue"), value: <b className="m-big">{formatMoney(rep.revenue)}</b> },
                  { label: `${tr("common.sales")} · ${v.sales_count}`, value: formatMoney(v.sales_total) },
                  { label: tr("common.returns"), value: v.returns_total > 0 ? `−${formatMoney(v.returns_total)}` : formatMoney(0) },
                  { label: tr("common.in_cash"), value: formatMoney(rep.sales_cash - rep.returns_cash) },
                  { label: tr("common.by_card"), value: formatMoney(rep.sales_card - rep.returns_card) },
                ]}
              />
            </section>
            <p className="m-group">{tr("m.till_opened", { no: checkNo("sale", v.number), at: hhmm(v.opened_at), name: v.opened_by })}</p>
          </>
        )}
        <section className="m-block">
          <Switch label={tr("m.till_photos")} on={photos} onChange={onPhotos} />
          {!phone.me.own_device && <Line icon="user" title={tr("m.exit")} onClick={phone.onSwitch} />}
        </section>
      </div>
      <footer className="m-pay">
        <div className="m-acts">
          {mayStart(env.me, "cash") && <Act icon="plus" label={tr("pos.cash_in")} on={op === "in"} onClick={cash("in")} />}
          {mayStart(env.me, "cash_out") && <Act icon="minus" label={tr("pos.cash_out")} on={op === "out"} onClick={cash("out")} />}
          <DutyButton
            env={phone}
            icon={({ count, onClick }) => <Act icon="user" label={tr("kit.on_duty")} badge={count} on={crew} onClick={onClick} />}
            frame={(d) => slot && createPortal(<Part {...d} />, slot)}
            {...s.duty}
          />
        </div>
        <Btn onClick={() => void s.closeShift()}>{tr("pos.close_shift")}</Btn>
      </footer>
    </>
  );
}

function Act({ icon, label, badge, on, onClick }: { icon: IconName; label: string; badge?: number; on: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-expanded={on} aria-label={badge ? tr("kit.on_duty_named", { count: badge }) : label} onClick={onClick}>
      <i>
        <Icon name={icon} size={24} />
        {badge ? <span className="m-badge">{badge}</span> : null}
      </i>
      <span>{label}</span>
    </button>
  );
}
