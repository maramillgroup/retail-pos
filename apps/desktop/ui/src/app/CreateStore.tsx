import { useRef, useState, type ChangeEvent, type ComponentProps, type FormEvent, type ReactNode } from "react";
import { Banner, Button, ChoiceTile, EntryScreen, PIN_LENGTH, PinKeys, pinGoesOn, TextField } from "@retail/ui-kit";
import type { OwnerStore } from "../api/generated/OwnerStore";
import { tr } from "../i18n";
import { PinRow } from "./ChangePin";
import { NewPassword, NO_PASSWORD } from "./NewPassword";
import { pinProblem, useCreateStore, useRestorePassword, type DeviceAbout, type KnownOwner, type OnConnected, type OnPickStore, type StoreFields } from "./ownerEntry";

/** Новый магазин на первом экране программы (ADR-0110): три коротких шага, затем владелец сразу в магазине. */
export function CreateStore({ mail, device, owner, onConnected, onPick, onBack }: { mail: boolean; device: DeviceAbout; /** Добавляет ещё один магазин. */ owner?: KnownOwner; onConnected: OnConnected; onPick: OnPickStore; onBack: () => void }) {
  const s = useCreateStore(mail, device, onConnected, owner);
  const field = (key: keyof StoreFields, label: string, rest: { type?: string; autoComplete?: string; hint?: string; maxLength?: number; autoFocus?: boolean } = {}) => (
    <TextField label={label} required value={s.fields[key]} onChange={(e) => s.set(key, e.target.value)} {...rest} />
  );
  if (s.step === "pin")
    return (
      <EntryScreen title={tr("app.own_pin")} lead={tr("app.own_pin_lead")}>
        <div className="uk-card uk-form-card">
          <OwnPinForm busy={s.busy} error={s.error} last={!s.mail} onBack={s.back} onDone={s.pinDone} />
        </div>
      </EntryScreen>
    );
  if (s.step === "code")
    return (
      <EntryScreen title={tr("app.code_title")} lead={tr("app.code_lead", { email: s.email })}>
        <CodeForm busy={s.busy} error={s.error} again={s.again} onBack={s.back} onDone={s.codeDone} onResend={s.resend} />
      </EntryScreen>
    );
  if (s.step === "stores")
    return (
      <StoresScreen
        lead={tr("app.has_stores_lead", { email: s.email })}
        stores={s.stores}
        busy={s.busy}
        error={s.error}
        add={{ text: tr("app.create_another", { name: s.fields.store_name.trim() }), go: s.another }}
        onPick={(store) => onPick({ email: s.email, password: s.fields.password }, store)}
        onBack={s.back}
      />
    );
  if (owner)
    return (
      <EntryScreen title={tr("app.new_store")} lead={tr("app.another_store_lead")}>
        <Card onSubmit={s.aboutDone} error={s.error} actions={<Actions onBack={onBack} busy={s.busy} text={tr("pos.step_next")} />}>
          {field("store_name", tr("common.store_name"), { maxLength: 120, autoFocus: true })}
          {field("city", tr("settings.city"), { maxLength: 60 })}
        </Card>
      </EntryScreen>
    );
  return (
    <EntryScreen title={tr("app.new_store")} lead={tr("app.new_store_lead")}>
      <Card onSubmit={s.aboutDone} error={s.error} actions={<Actions onBack={onBack} busy={s.busy} text={tr("pos.step_next")} />}>
        {field("store_name", tr("common.store_name"), { maxLength: 120, autoFocus: true })}
        {field("city", tr("settings.city"), { maxLength: 60 })}
        {field("owner_name", tr("app.your_name"), { maxLength: 60, autoComplete: "given-name" })}
        {field("email", tr("app.your_email"), { type: "email", autoComplete: "username", hint: mail ? tr("app.your_email_hint") : undefined })}
        {field("password", tr("app.password"), { type: "password", autoComplete: "new-password", hint: tr("app.password_hint") })}
        <TextField label={tr("app.password_again")} type="password" autoComplete="new-password" required value={s.repeat} onChange={(e) => s.setRepeat(e.target.value)} />
      </Card>
    </EntryScreen>
  );
}

/** «Какой магазин подключить?»: у владельца их несколько (ADR-0110). */
export function StoresScreen({ lead, stores, busy, error, add, onPick, onBack }: { lead: string; stores: OwnerStore[]; busy: boolean; error: string | null; /** Нет — создавать магазины на этом сервере нельзя. */ add?: { text: string; go: () => void }; onPick: (store: OwnerStore) => void; onBack: () => void }) {
  const [picked, setPicked] = useState<string | null>(null);
  const store = stores.find((x) => x.store_id === picked);
  return (
    <EntryScreen title={tr("app.which_store")} lead={lead}>
      <Card onSubmit={() => store && onPick(store)} error={error} actions={<Actions onBack={onBack} busy={busy} disabled={!store} text={tr("app.connect_store")} />}>
        <div className="uk-entry-stores" role="radiogroup" aria-label={tr("app.which_store")}>
          {stores.map((x) => (
            <ChoiceTile key={x.store_id} title={x.name} desc={x.city} selected={x.store_id === picked} disabled={busy} onClick={() => setPicked(x.store_id)} />
          ))}
        </div>
      </Card>
      {add && (
        <Button block disabled={busy} onClick={add.go}>
          {add.text}
        </Button>
      )}
    </EntryScreen>
  );
}

/** Поля восстановления пароля: e-mail, затем код из письма и новый пароль — на экране входа и в «Настройках». */
export function useRestoreForm(onDone: (email: string) => void) {
  const s = useRestorePassword(onDone);
  const [v, setV] = useState(NO_PASSWORD);
  const [differs, setDiffers] = useState(false);
  const submit = () => {
    if (s.busy) return;
    if (!s.sent) return s.send();
    setDiffers(v.next !== v.again);
    if (v.next === v.again) s.save(v.first, v.next, v.again);
  };
  const body = s.sent ? (
    <>
      <NewPassword
        step={tr("app.step_code")}
        first={({ value, onChange, ...rest }) => <CodeField {...rest} value={String(value)} onChange={(code) => onChange?.({ target: { value: code } } as ChangeEvent<HTMLInputElement>)} />}
        value={v}
        onChange={(x) => {
          setDiffers(false);
          setV(x);
        }}
        problem={differs ? { at: "again", text: tr("settings.password_differs") } : null}
      />
      <Button variant="text" disabled={s.busy} onClick={s.send}>
        {tr("app.send_again")}
      </Button>
    </>
  ) : (
    <TextField label={tr("app.owner_email")} type="email" autoComplete="username" required autoFocus value={s.email} onChange={(e) => s.setEmail(e.target.value)} />
  );
  return { s, body, submit, text: tr(s.sent ? "app.save_password" : "app.send_code"), lead: s.sent ? tr("app.restore_sent", { email: s.email.trim() }) : tr("app.restore_lead") };
}

/** «Забыли пароль?»: код приходит на e-mail владельца. */
export function RestorePassword({ onDone, onBack }: { onDone: (email: string) => void; onBack: () => void }) {
  const { s, body, submit, text, lead } = useRestoreForm(onDone);
  return (
    <EntryScreen title={tr("app.restore_password")} lead={lead}>
      <Card onSubmit={submit} error={s.error} actions={<Actions onBack={s.sent ? s.back : onBack} busy={s.busy} text={text} />}>
        {body}
      </Card>
    </EntryScreen>
  );
}

function Card({ onSubmit, error, actions, children }: { onSubmit: () => void; error: string | null; actions: ReactNode; children: ReactNode }) {
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit();
  };
  return (
    <form className="uk-card uk-form-card" onSubmit={submit}>
      {children}
      {error && <Banner kind="error">{error}</Banner>}
      {actions}
    </form>
  );
}

function Actions({ onBack, busy, disabled = false, text }: { /** Нет — стрелка назад своя: телефон. */ onBack?: () => void; busy: boolean; disabled?: boolean; text: string }) {
  return (
    <div className="uk-dialog__actions">
      {onBack && (
        <Button disabled={busy} onClick={onBack}>
          {tr("kit.back")}
        </Button>
      )}
      <Button type="submit" variant="primary" disabled={busy || disabled}>
        {busy ? tr("app.wait") : text}
      </Button>
    </div>
  );
}

function CodeField({ value, onChange, ...rest }: Omit<ComponentProps<"input">, "value" | "onChange"> & { value: string; onChange: (v: string) => void }) {
  return <TextField {...rest} label={tr("app.code_title")} inputMode="numeric" autoComplete="one-time-code" required autoFocus value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))} />;
}

function CodeForm({ busy, error, again, onBack, onDone, onResend }: { busy: boolean; error: string | null; again: boolean; onBack: () => void; onDone: (code: string) => void; onResend: () => void }) {
  const [code, setCode] = useState("");
  return (
    <Card onSubmit={() => onDone(code)} error={error} actions={<Actions onBack={onBack} busy={busy} text={tr("app.create_store")} />}>
      <CodeField value={code} onChange={setCode} />
      {again && !error && <Banner kind="info">{tr("app.code_sent_again")}</Banner>}
      <Button variant="text" disabled={busy} onClick={onResend}>
        {tr("app.send_again")}
      </Button>
    </Card>
  );
}

/** Свой PIN-код нового владельца — теми же полями, что и смена PIN-кода. */
export function OwnPinForm({ busy, error, last, onBack, onDone }: { busy: boolean; error: string | null; last: boolean; onBack?: () => void; onDone: (pin: string) => void }) {
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [problem, setProblem] = useState<ReturnType<typeof pinProblem>>(null);
  const [active, setActive] = useState<"pin" | "again">("pin");
  const refs = { pin: useRef<HTMLInputElement>(null), again: useRef<HTMLInputElement>(null) };
  const submit = () => {
    if (busy) return;
    const bad = pinProblem(pin, again);
    setProblem(bad);
    if (!bad) return onDone(pin);
    if (bad.at === "pin") setPin("");
    setAgain("");
    refs[bad.at].current?.focus();
  };
  const typed = (at: "pin" | "again", keys: boolean) => (v: string) => {
    setProblem(null);
    if (at === "again") return setAgain(v);
    setPin(v);
    if (v.length === PIN_LENGTH && pin.length < PIN_LENGTH && (keys || pinGoesOn())) refs.again.current?.focus();
  };
  const row = (at: "pin" | "again", label: string, value: string, onEnter: () => void) => (
    <PinRow label={label} value={value} onChange={typed(at, false)} autoFocus={at === "pin"} inputRef={refs[at]} onEnter={onEnter} onFocus={() => setActive(at)} error={problem?.at === at ? problem.text : null} />
  );
  return (
    <form
      className="uk-pin-form"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {row("pin", tr("kit.pin"), pin, () => (pin.length === PIN_LENGTH ? refs.again.current?.focus() : submit()))}
      {row("again", tr("app.own_pin_again"), again, submit)}
      <PinKeys value={active === "pin" ? pin : again} onChange={typed(active, true)} disabled={busy}>
        <span className="uk-field__hint">{tr("app.own_pin_hint")}</span>
      </PinKeys>
      {error && <Banner kind="error">{error}</Banner>}
      <Actions onBack={onBack} busy={busy} text={tr(last ? "app.create_store" : "pos.step_next")} />
    </form>
  );
}
