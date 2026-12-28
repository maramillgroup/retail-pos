import { useState, type FormEvent, type ReactNode } from "react";
import { Icon } from "@retail/ui-kit";
import { OwnPinForm } from "@desktop/app/CreateStore";
import { useCreateStore, useRestorePassword, type KnownOwner, type OnConnected, type OnPickStore, type StoreFields } from "@desktop/app/ownerEntry";
import { tr } from "../i18n";
import type { OwnerStore } from "@desktop/api/generated/OwnerStore";
import { Btn, Failed, Field, Line } from "../ui/parts";
import { BackArrow } from "./Entry";
import { phonePlatform } from "./phone";

/** Новый магазин с телефона (ADR-0110). Телефон становится личным телефоном владельца: дальше он входит без выбора имени. */
export function CreateStore({ mail, owner, deviceName, onConnected, onPick, onBack }: { mail: boolean; /** Добавляет ещё один магазин. */ owner?: KnownOwner; deviceName?: string; onConnected: OnConnected; onPick: OnPickStore; onBack: () => void }) {
  const s = useCreateStore(mail, { device_name: deviceName || tr("m.phone_name_example"), platform: phonePlatform(navigator.userAgent), personal: true }, onConnected, owner);
  const [code, setCode] = useState("");
  const field = (key: keyof StoreFields, label: string, rest: { type?: string; inputMode?: "email"; autoComplete?: string; hint?: string; maxLength?: number } = {}) => (
    <Field label={label} required value={s.fields[key]} onChange={(e) => s.set(key, e.target.value)} {...rest} />
  );
  if (s.step === "pin")
    return (
      <Step title={tr("app.own_pin")} lead={tr("app.own_pin_lead")} onBack={s.back}>
        <div className="uk-card uk-form-card">
          <OwnPinForm busy={s.busy} error={s.error} last={!s.mail} onDone={s.pinDone} />
        </div>
      </Step>
    );
  if (s.step === "code")
    return (
      <Step title={tr("app.code_title")} lead={tr("app.code_lead", { email: s.email })} onBack={s.back} onSubmit={() => s.codeDone(code)}>
        <CodeField value={code} onChange={setCode} />
        {s.again && !s.error && <p className="m-note" role="status">{tr("app.code_sent_again")}</p>}
        <Go busy={s.busy} error={s.error} text={tr("app.create_store")} />
        <Btn disabled={s.busy} onClick={s.resend}>
          {tr("app.send_again")}
        </Btn>
      </Step>
    );
  if (s.step === "stores")
    return (
      <StoresStep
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
      <Step title={tr("app.new_store")} lead={tr("app.another_store_lead")} onBack={onBack} onSubmit={s.aboutDone}>
        {field("store_name", tr("common.store_name"), { maxLength: 120 })}
        {field("city", tr("settings.city"), { maxLength: 60 })}
        <Go busy={s.busy} error={s.error} text={tr("m.next")} />
      </Step>
    );
  return (
    <Step title={tr("app.new_store")} lead={tr("app.new_store_lead")} onBack={onBack} onSubmit={s.aboutDone}>
      {field("store_name", tr("common.store_name"), { maxLength: 120 })}
      {field("city", tr("settings.city"), { maxLength: 60 })}
      {field("owner_name", tr("app.your_name"), { maxLength: 60, autoComplete: "given-name" })}
      {field("email", tr("app.your_email"), { type: "email", inputMode: "email", autoComplete: "username", hint: mail ? tr("app.your_email_hint") : undefined })}
      {field("password", tr("app.password"), { type: "password", autoComplete: "new-password", hint: tr("app.password_hint") })}
      <Field label={tr("app.password_again")} type="password" autoComplete="new-password" required value={s.repeat} onChange={(e) => s.setRepeat(e.target.value)} />
      <Go busy={s.busy} error={s.error} text={tr("m.next")} />
    </Step>
  );
}

/** «Какой магазин подключить?»: у владельца их несколько (ADR-0110). */
export function StoresStep({ lead, stores, busy, error, add, onPick, onBack }: { lead: string; stores: OwnerStore[]; busy: boolean; error: string | null; add?: { text: string; go: () => void }; onPick: (store: OwnerStore) => void; onBack: () => void }) {
  return (
    <Step title={tr("app.which_store")} lead={lead} onBack={onBack}>
      <div className="m-entry__whose">
        {stores.map((x) => (
          <Line key={x.store_id} title={x.name} sub={x.city} disabled={busy} onClick={() => onPick(x)} />
        ))}
      </div>
      {error && <Failed text={error} />}
      {add && (
        <Btn kind="soft" disabled={busy} onClick={add.go}>
          {add.text}
        </Btn>
      )}
    </Step>
  );
}

export function RestorePassword({ onDone, onBack }: { onDone: (email: string) => void; onBack: () => void }) {
  const s = useRestorePassword(onDone);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  if (!s.sent)
    return (
      <Step title={tr("app.restore_password")} lead={tr("app.restore_lead")} onBack={onBack} onSubmit={s.send}>
        <Field label={tr("app.owner_email")} type="email" inputMode="email" autoComplete="username" required value={s.email} onChange={(e) => s.setEmail(e.target.value)} />
        <Go busy={s.busy} error={s.error} text={tr("app.send_code")} />
      </Step>
    );
  return (
    <Step title={tr("app.restore_password")} lead={tr("app.restore_sent", { email: s.email.trim() })} onBack={s.back} onSubmit={() => s.save(code, password, repeat)}>
      <CodeField value={code} onChange={setCode} />
      <Field label={tr("settings.password_new")} type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      <Field label={tr("settings.password_again")} type="password" autoComplete="new-password" required value={repeat} onChange={(e) => setRepeat(e.target.value)} />
      <Go busy={s.busy} error={s.error} text={tr("app.save_password")} />
    </Step>
  );
}

/** Один шаг до входа: значок, заголовок, пояснение и содержимое. */
export function Step({ title, lead, onBack, onSubmit, children }: { title: string; lead: string; onBack?: () => void; onSubmit?: () => void; children: ReactNode }) {
  const body = (
    <>
      {onBack && <BackArrow onBack={onBack} />}
      <div className="m-entry__top">
        <span className="m-logo">
          <Icon name="pos" size={34} />
        </span>
        <h1>{title}</h1>
        <p>{lead}</p>
      </div>
      {children}
    </>
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit?.();
  };
  return (
    <div className="m-app">
      <div className="m-scroll">
        {onSubmit ? (
          <form className="m-entry" onSubmit={submit}>
            {body}
          </form>
        ) : (
          <div className="m-entry">{body}</div>
        )}
      </div>
    </div>
  );
}

function CodeField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return <Field label={tr("app.code_title")} big inputMode="numeric" autoComplete="one-time-code" required value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))} />;
}

function Go({ busy, error, text }: { busy: boolean; error: string | null; text: string }) {
  return (
    <>
      {error && <Failed text={error} />}
      <Btn kind="main" type="submit" disabled={busy}>
        {busy ? tr("app.wait") : text}
      </Btn>
    </>
  );
}
