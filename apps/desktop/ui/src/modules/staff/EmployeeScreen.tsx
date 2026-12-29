import { useEffect, useRef, useState } from "react";
import {
  Banner,
  Button,
  CardFields,
  CardScreen,
  ColumnsMenu,
  DataTable,
  DocActions,
  DocHeader,
  DocSection,
  KpiCards,
  Skeleton,
  SettingLine,
  SettingsEntry,
  StatusPill,
  Toast,
  dmy,
  formatDateTime,
  formatMoney,
  formatPhone,
  localDay,
  plural,
  todayIso,
  usePhone,
  type Column,
  type ConfirmBy,
} from "@retail/ui-kit";
import { api, RequestError, type EmployeeEvent, type EmployeeRight, type EmployeeShift, type EmployeeView, type Me, type PayEntry, type StaffRole, type StoreDevice } from "../../api/client";
import { ActionConfirm } from "../../app/security";
import { useCrumbs } from "../../app/crumbs";
import type { ListView } from "../../app/prefs";
import { MONTHS, MONTHS_IN } from "../money/Shifts";
import { PrintExport } from "../print/PrintExport";
import { useStoredView } from "../stock/receipt/ReceiptDoc";
import { EmployeePanel } from "./EmployeePanel";
import { PhoneCodeDialog, phonesOf } from "./PhoneCodeDialog";
import { RightPanel } from "./RightPanel";
import { SchemePanel } from "./SchemePanel";
import { entryBasis, entryTitle, schemeFields, schemeText } from "./payModel";
import { TempPin } from "./TempPin";
import { CLOSE_REASONS, canClose, canEdit, canIssue, eventText, fullName, hoursText, loginText, nowText, rightText, TILL_RIGHTS } from "./model";
import { tr, trForms } from "../../i18n";

const CHECKS: [string, string, string] = trForms("common.check_forms");
const HOURS: [string, string, string] = trForms("staff.hour_forms");

/** Столбец таблицы карточки: `text` — и на экране, и в печати. */
interface TextColumn<T> extends Omit<Column<T>, "render"> {
  text: (r: T) => string;
}
const onScreen = <T,>(cols: TextColumn<T>[]): Column<T>[] => cols.map((c) => ({ ...c, render: c.text }));

const hm = (iso: string) => formatDateTime(iso).split(", ")[1] ?? "";
const SHIFT_COLUMNS: TextColumn<EmployeeShift>[] = [
  { key: "date", title: tr("common.date"), sortValue: (s) => s.started_at, text: (s) => dmy(localDay(s.started_at)) },
  { key: "start", title: tr("staff.shift_start"), text: (s) => hm(s.started_at) },
  { key: "end", title: tr("staff.shift_end"), text: (s) => (s.ended_at ? hm(s.ended_at) : "—") },
  { key: "hours", title: tr("staff.hours"), align: "right", sortValue: (s) => s.minutes, text: (s) => (s.ended_at ? hoursText(s.minutes) : tr("staff.on_shift").toLowerCase()) },
  { key: "checks", title: tr("staff.checks"), align: "right", hideBelow: 760, sortValue: (s) => s.checks, text: (s) => String(s.checks) },
  { key: "sales", title: tr("common.sales"), align: "right", sortValue: (s) => s.sales, text: (s) => formatMoney(s.sales) },
];
const HISTORY_COLUMNS: TextColumn<EmployeeEvent>[] = [
  { key: "at", title: tr("common.date_time"), sortValue: (h) => h.at, text: (h) => formatDateTime(h.at) },
  { key: "action", title: tr("common.action"), text: (h) => eventText(h).action },
  { key: "who", title: tr("common.employee"), text: (h) => h.author || "—" },
  { key: "conf", title: tr("common.confirmation"), hideBelow: 760, text: (h) => eventText(h).confirmed },
  { key: "note", title: tr("common.comment"), wrap: true, text: (h) => eventText(h).note },
];

const PAY_COLUMNS: TextColumn<PayEntry>[] = [
  { key: "date", title: tr("common.date"), sortValue: (p) => p.date, text: (p) => dmy(p.date) },
  { key: "what", title: tr("pos.operation"), text: entryTitle },
  { key: "basis", title: tr("pay.basis"), wrap: true, text: entryBasis },
  { key: "who", title: tr("common.employee"), hideBelow: 760, text: (p) => p.author ?? "—" },
  { key: "sum", title: tr("kit.sum"), align: "right", sortValue: (p) => p.amount, text: (p) => formatMoney(p.amount) },
];

type Ask = "pin" | "close" | "open";

/**
 * Карточка сотрудника (макет EmployeeView, ADR-0050): показатели месяца, «Личные данные» — с правом, «Вход в программу»,
 * «Смены», «История». Временный PIN-код после сброса и открытия доступа показывается один раз.
 */
export function EmployeeScreen({ session, me, id, onLock }: { session: string; me: Me; id: string; onLock: (reason: string | null) => void }) {
  const onPhone = usePhone() !== null;
  const [d, setD] = useState<EmployeeView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [roles, setRoles] = useState<StaffRole[] | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [pin, setPin] = useState<string | null>(null);
  const [share, setShare] = useState(false);
  /** Личные телефоны; `null` — права «Устройства» нет или список не ответил: строки в карточке нет. */
  const [phones, setPhones] = useState<StoreDevice[] | null>(null);
  const [connect, setConnect] = useState(false);
  const [tick, setTick] = useState(0);
  const lock = useRef(onLock);
  lock.current = onLock;
  const shiftCols = onScreen(SHIFT_COLUMNS);
  const payCols = onScreen(PAY_COLUMNS);
  const historyCols = onScreen(HISTORY_COLUMNS);
  const [shiftView, setShiftView] = useStoredView("staff.shifts", shiftCols);
  const [payView, setPayView] = useStoredView("staff.pay", payCols);
  const [scheme, setScheme] = useState(false);
  const [right, setRight] = useState<EmployeeRight | null>(null);
  const [historyView, setHistoryView] = useStoredView("staff.history", historyCols);
  useEffect(() => {
    let live = true;
    api
      .employee(session, id)
      .then((v) => live && setD(v))
      .catch((e: unknown) => {
        if (!live) return;
        if (e instanceof RequestError && e.status === 401) return lock.current(null);
        setError(e instanceof RequestError && e.status === 404 ? tr("staff.not_found") : e instanceof Error ? e.message : tr("staff.card_failed"));
      });
    return () => {
      live = false;
    };
  }, [session, id, tick]);
  const canDevices = me.permissions.includes("settings.devices");
  useEffect(() => {
    if (!canDevices) return;
    let live = true;
    api.devices(session).then(
      (all) => live && setPhones(phonesOf(all, id)),
      () => live && setPhones(null),
    );
    return () => {
      live = false;
    };
  }, [session, id, tick, canDevices]);
  const e = d?.employee;
  const name = e ? fullName(e) : tr("common.employee");
  useCrumbs([{ label: tr("kit.staff") }, { label: tr("settings.employees"), href: "#/staff" }, { label: name }]);
  if (error) return <Banner kind="error">{error}</Banner>;
  if (!d || !e) return <Skeleton />;

  const again = (text: string) => {
    setAsk(null);
    setToast(text);
    setTick((t) => t + 1);
  };
  const self = e.user_id === me.user_id;
  const closed = e.closed_at !== null;
  const personal = me.permissions.includes("staff.personal.view");
  const month = Number(d.month.slice(5)) - 1;
  const hired = e.hired_at ? tr("staff.works_from", { date: dmy(e.hired_at) }) : "";
  const phone = formatPhone(e.phone);
  const badge = e.badge_at ? tr("staff.issued_at", { date: dmy(localDay(e.badge_at)) }) : tr("staff.badge_none");
  const pinText = closed ? "—" : e.pin_temporary ? tr("staff.pin_temporary") : tr("staff.pin_set");
  const edit = async () => {
    try {
      setRoles((await api.employees(session)).roles);
    } catch (x) {
      if (x instanceof RequestError && x.status === 401) return onLock(null);
      setMessage(x instanceof Error ? x.message : tr("staff.card_failed"));
    }
  };
  const main: [string, string][] = [
    [tr("staff.position"), e.position ?? "—"],
    [tr("common.role"), e.role_name],
    [tr("suppliers.phone"), phone || "—"],
    ["WhatsApp", formatPhone(e.whatsapp) || "—"],
    [tr("staff.works_since"), e.hired_at ? dmy(e.hired_at) : "—"],
    [tr("common.comment"), e.note ?? "—"],
  ];
  // Свою схему меняет только владелец (ADR-0070).
  const canScheme = canEdit(me, e) && !closed && (!self || me.is_owner);
  // Себе действия в кассе меняет только владелец; у самого владельца меняют только пределы (ADR-0119).
  const canRights = canEdit(me, e) && !closed && (!self || me.is_owner);
  const limited = (code: string) => code === "pos.return" || code === "pos.discount.manual";
  const next = d.pay?.schemes.filter((s) => s.valid_from > todayIso()).at(-1);
  const kpis = [
    { label: tr("staff.shifts_in", { month: MONTHS_IN[month] ?? "" }), value: String(d.month_shifts), sub: `${hoursText(d.month_minutes)} ${plural(Math.round(d.month_minutes / 60), HOURS)}` },
    { label: tr("staff.sales_for", { month: MONTHS[month] ?? "" }), value: formatMoney(d.month_sales), sub: `${d.month_checks} ${plural(d.month_checks, CHECKS)}` },
    ...(d.pay
      ? [
          { label: tr("pay.accrued_for", { month: MONTHS[month] ?? "" }), value: formatMoney(d.pay.accrued), sub: tr("pay.paid_sum", { sum: formatMoney(d.pay.paid) }) },
          { label: tr("pay.due"), value: formatMoney(d.pay.due), sub: tr("pay.due_on", { date: dmy(todayIso()) }) },
        ]
      : []),
  ];

  const confirm = async (by: ConfirmBy, reason: string) => {
    if (ask === "close") {
      const code = CLOSE_REASONS.find(([, t]) => t === reason)?.[0] ?? reason;
      await api.closeAccess(session, id, { reason: code, confirmation: by });
      return again(tr("staff.access_closed"));
    }
    const made = ask === "open" ? await api.openAccess(session, id, by) : await api.resetEmployeePin(session, id, by);
    setPin(made.temporary_pin);
    // Свой PIN-код: сеанс уже закрыт — карточку не обновлять, вход заново после «Готово».
    if (self) return setAsk(null);
    again(ask === "open" ? tr("staff.access_opened") : tr("staff.pin_was_reset"));
  };

  const menu = <T,>(cols: Column<T>[], view: ListView, save: (v: ListView | null) => void) => (
    <ColumnsMenu
      columns={cols.map((c, i) => ({ key: c.key, title: c.title, locked: i === 0 }))}
      order={view.order}
      hidden={view.hidden}
      onChange={(n) => save({ ...view, order: n.order, hidden: n.hidden })}
      onReset={() => save(null)}
    />
  );
  const table = <T,>(cols: TextColumn<T>[], rows: T[], view: ListView) => {
    const shown = view.order.flatMap((k) => cols.filter((c) => c.key === k && !view.hidden.includes(k)));
    return { head: shown.map((c) => c.title), rows: rows.map((r) => shown.map((c) => c.text(r))) };
  };
  const none = <div className="uk-ds__empty">{tr("common.no_records")}</div>;

  return (
    <CardScreen
      header={
        <DocHeader
          title={name}
          status={closed || e.on_shift ? <StatusPill kind={closed ? "warn" : "ok"}>{nowText(e)}</StatusPill> : undefined}
          // На телефоне роль — строкой ниже, рядом с ручной скидкой.
          meta={[e.position ?? (onPhone ? null : e.role_name), phone, hired].filter(Boolean).join(" · ")}
          actions={
            <DocActions
              items={[
                ...(onPhone && e.phone ? [{ icon: "call" as const, label: tr("staff.call"), href: `tel:${e.phone}` }] : []),
                ...(canEdit(me, e) ? [{ icon: "pencil" as const, label: tr("common.edit"), text: tr("common.edit"), popup: "dialog" as const, onClick: () => void edit() }] : []),
                ...(canIssue(me, e) ? [{ icon: "key" as const, label: tr("staff.reset_pin"), text: tr("staff.reset_pin"), popup: "dialog" as const, onClick: () => setAsk("pin") }] : []),
                { icon: "share" as const, label: tr("kit.share_all"), popup: "dialog" as const, onClick: () => setShare(true) },
                ...(canClose(me, e)
                  ? [{ icon: "lock" as const, label: closed ? tr("staff.open_access") : tr("staff.close_access"), danger: !closed, popup: "dialog" as const, onClick: () => setAsk(closed ? "open" : "close") }]
                  : []),
              ]}
            />
          }
        />
      }
      fields={main.map(([k, v], i) => [k, i === 1 && me.permissions.includes("settings.roles") ? <a href="#/settings/roles">{v}</a> : v])}
      banners={message && <Banner kind="error">{message}</Banner>}
      after={
        <>
          {roles && (
            <EmployeePanel
              session={session}
              me={me}
              view={d}
              roles={roles}
              onSaved={() => {
                setRoles(null);
                again(tr("staff.saved"));
              }}
              onClose={() => setRoles(null)}
            />
          )}
          {scheme && d.pay && (
            <SchemePanel
              session={session}
              user={id}
              name={name}
              schemes={d.pay.schemes}
              onSaved={(text) => {
                setScheme(false);
                again(text);
              }}
              onClose={() => setScheme(false)}
              onLock={onLock}
            />
          )}
          {right && (
            <RightPanel
              session={session}
              user={id}
              name={name}
              right={right}
              owner={e.role_code === "owner"}
              onSaved={() => {
                setRight(null);
                again(tr("staff.right_saved"));
              }}
              onClose={() => setRight(null)}
              onLock={onLock}
            />
          )}
          {ask && (
            <ActionConfirm
              group={ask === "pin" ? "badges" : "access"}
              title={ask === "pin" ? tr("staff.reset_pin_question") : tr(ask === "close" ? "staff.close_question" : "staff.open_question", { name: e.first_name })}
              text={ask === "pin" ? tr("staff.reset_pin_text") : ask === "close" ? [e.on_shift ? tr("staff.close_on_shift") : "", tr("staff.close_text")].filter(Boolean).join(" ") : tr("staff.open_text")}
              okLabel={ask === "pin" ? tr("staff.reset") : ask === "close" ? tr("staff.close_access") : tr("staff.open_access")}
              reasonLabel={ask === "close" ? tr("kit.reason") : undefined}
              reasons={ask === "close" ? CLOSE_REASONS.map(([, t]) => t) : undefined}
              danger={ask === "close"}
              onConfirm={confirm}
              onClose={() => setAsk(null)}
            />
          )}
          {pin && (
            <TempPin
              pin={pin}
              onDone={() => {
                setPin(null);
                if (self) onLock(null);
              }}
            />
          )}
          {connect && (
            <PhoneCodeDialog
              session={session}
              user={id}
              name={e.first_name}
              onConnected={() => {
                setConnect(false);
                again(tr("staff.phone_connected"));
              }}
              onClose={() => setConnect(false)}
            />
          )}
          {toast && !pin && <Toast top message={toast} onDone={() => setToast(null)} />}
          {share && (
            <PrintExport
              session={session}
              storeName={me.store_name}
              title={name}
              subtitle={e.position ?? e.role_name}
              card
              forms={[
                {
                  key: "card",
                  title: tr("print.card"),
                  desc: tr("print.card_desc"),
                  name: tr("staff.main"),
                  heading: name,
                  subtitle: e.position ?? e.role_name,
                  table: { head: [tr("products.indicator"), tr("common.value")], rows: [...main, ...kpis.map((k) => [k.label, `${k.value} · ${k.sub}`])] },
                  fileName: `${name} ${dmy(todayIso())}`,
                },
              ]}
              parts={[
                { key: "main", label: tr("staff.main"), title: tr("staff.main"), on: true, locked: true },
                { key: "shifts", label: tr("staff.shifts"), title: tr("staff.shifts"), on: true, table: table(SHIFT_COLUMNS, d.shifts, shiftView) },
                ...(d.pay ? [{ key: "pay", label: tr("pay.entries"), title: tr("pay.entries"), table: table(PAY_COLUMNS, d.pay.entries, payView) }] : []),
                { key: "history", label: tr("common.history"), title: tr("common.history"), table: table(HISTORY_COLUMNS, d.history, historyView) },
              ]}
              labels={canIssue(me, e) ? { kind: "badges", people: [{ id, name, position: e.position ?? e.role_name }], onIssued: () => setTick((t) => t + 1) } : undefined}
              onError={setMessage}
              onClose={() => setShare(false)}
            />
          )}
        </>
      }
    >
      <KpiCards label={tr("staff.month_totals")} items={kpis} />
      {personal && (
        <DocSection title={tr("staff.personal")} label={tr("staff.personal")}>
          <CardFields
            fields={[
              [tr("staff.birth_date"), e.birth_date ? dmy(e.birth_date) : "—"],
              [tr("staff.iin"), d.personal_tax_id ? `••••••••${d.personal_tax_id.slice(-4)}` : "—"],
            ]}
          />
        </DocSection>
      )}
      <DocSection title={tr("staff.sign_in")} label={tr("staff.sign_in")} tools={phones && !closed && <Button onClick={() => setConnect(true)}>{tr("settings.phone_connect")}</Button>}>
        <CardFields
          fields={[
            [tr("receipt.badge"), badge],
            [tr("kit.pin"), pinText],
            [tr("staff.last_login"), loginText(e)],
            ...(phones && !closed ? [[tr("staff.own_phone"), phones.map((p) => p.name).join(", ") || tr("staff.phone_none")] as [string, string]] : []),
          ]}
          note={tr("staff.badge_hint")}
        />
      </DocSection>
      {d.rights.length > 0 && (
        <DocSection title={tr("staff.till_rights")} label={tr("staff.till_rights")}>
          <div className="uk-ds__rows">
            {d.rights.map((r) => {
              const title = TILL_RIGHTS[r.code] ?? r.code;
              return canRights && (e.role_code !== "owner" || limited(r.code)) ? <SettingsEntry key={r.code} title={title} hint={rightText(r)} onClick={() => setRight(r)} /> : <SettingLine key={r.code} name={title} summary={rightText(r)} />;
            })}
          </div>
        </DocSection>
      )}
      {d.pay && (
        <DocSection title={tr("pay.scheme")} label={tr("pay.scheme")} tools={canScheme && <Button onClick={() => setScheme(true)}>{e.scheme ? tr("common.edit") : tr("pay.set_scheme")}</Button>}>
          {e.scheme ? <CardFields fields={schemeFields(e.scheme)} note={next && tr("pay.next_scheme", { date: dmy(next.valid_from), scheme: schemeText(next) })} /> : <div className="uk-ds__empty">{next ? tr("pay.next_scheme", { date: dmy(next.valid_from), scheme: schemeText(next) }) : tr("pay.no_scheme_yet")}</div>}
        </DocSection>
      )}
      {d.pay && (
        <DocSection title={tr("pay.entries")} label={tr("pay.entries")} tools={d.pay.entries.length > 0 && menu(payCols, payView, setPayView)}>
          {d.pay.entries.length ? (
            <DataTable caption={tr("pay.entries")} columns={payCols} rows={d.pay.entries} rowKey={(p) => `${p.id}${p.month}`} order={payView.order} hidden={payView.hidden} />
          ) : (
            none
          )}
        </DocSection>
      )}
      <DocSection title={tr("staff.shifts")} label={tr("staff.shifts")} tools={d.shifts.length > 0 && menu(shiftCols, shiftView, setShiftView)}>
        {d.shifts.length ? (
          <DataTable caption={tr("staff.shifts")} columns={shiftCols} rows={d.shifts} rowKey={(s) => `${s.shift_id}${s.started_at}`} rowHref={me.permissions.includes("money.cash.view") ? (s) => `#/money/shifts/${s.shift_id}` : undefined} rowLabel={(s) => `${tr("common.shift")} ${dmy(localDay(s.started_at))}`} order={shiftView.order} hidden={shiftView.hidden} />
        ) : (
          none
        )}
      </DocSection>
      <DocSection title={tr("common.history")} label={tr("common.history")} tools={d.history.length > 0 && menu(historyCols, historyView, setHistoryView)}>
        {d.history.length ? (
          <DataTable caption={tr("common.history")} columns={historyCols} rows={d.history} rowKey={(h) => `${h.at}${h.event}`} order={historyView.order} hidden={historyView.hidden} />
        ) : (
          none
        )}
      </DocSection>
    </CardScreen>
  );
}
