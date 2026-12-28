import { useCallback, useEffect, useRef, useState } from "react";
import { api, RequestError } from "@desktop/api/client";
import type { PhoneCodeFor } from "@desktop/api/generated/PhoneCodeFor";
import { OwnPinForm } from "@desktop/app/CreateStore";
import type { OnConnected } from "@desktop/app/ownerEntry";
import { tr } from "../i18n";
import { CodeScanner } from "../scan/CodeScanner";
import { Btn, Failed } from "../ui/parts";
import { knownShop, readLink } from "./connectCode";
import { Step } from "./CreateStore";
import { inApp, phonePlatform } from "./phone";
import { fromIcon } from "./shopIcon";

const LENGTH = 6;
type Link = { shop: string; code: string };

/**
 * Первый запуск (ADR-0117): сотрудник подключает свой телефон кодом из карточки — цифрами или QR-кодом. Владелец
 * магазина входит e-mail и паролем, новый магазин создают отсюда же.
 */
export function Connect({ canCreate, onOwner, onCreate, onConnected }: { canCreate: boolean; onOwner: () => void; onCreate: () => void; onConnected: OnConnected }) {
  const [opened] = useState(() => readLink(window.location.href));
  const safari = phonePlatform(navigator.userAgent) === "ios" && !inApp() && !fromIcon();
  // iPhone: у значка на экране «Домой» своё хранилище — подключённый в Safari телефон пришлось бы подключать ещё раз.
  const [icon, setIcon] = useState(safari && opened !== null);
  const [code, setCode] = useState("");
  const [scan, setScan] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [found, setFound] = useState<{ link: Link; who: PhoneCodeFor } | null>(null);
  const shop = knownShop();
  const done = useRef(onConnected);
  done.current = onConnected;

  const failed = useCallback((e: unknown) => {
    setError(e instanceof RequestError ? (e.offline ? tr("m.no_link") : e.message) : tr("app.device_register_failed"));
    setCode("");
    setBusy(false);
  }, []);
  const connect = useCallback(
    async (link: Link, pin?: string) => {
      setBusy(true);
      setError(null);
      try {
        const r = await api.phoneConnect({ ...link, platform: phonePlatform(navigator.userAgent), app_version: __APP_VERSION__, pin: pin ?? null });
        await done.current(r.device_token, r.store_name, pin === undefined ? undefined : { user: r.user_id, pin });
      } catch (e) {
        // Простой PIN-код исправляют здесь же; с кодом что-то не так — это покажет первый экран.
        failed(e);
      }
    },
    [failed],
  );
  const check = useCallback(
    async (link: Link) => {
      setBusy(true);
      setError(null);
      try {
        const who = await api.phoneCheck(link);
        // Свой PIN-код у сотрудника уже есть: телефон подключается сразу, входят этим PIN-кодом.
        if (!who.new_pin) return await connect(link);
        setFound({ link, who });
        setBusy(false);
      } catch (e) {
        failed(e);
      }
    },
    [connect, failed],
  );
  // Открыли QR-кодом — цифры вводить не нужно.
  const started = useRef(false);
  useEffect(() => {
    if (!opened || icon || started.current) return;
    started.current = true;
    void check(opened);
  }, [opened, icon, check]);

  if (icon)
    return (
      <Step title={tr("m.home_icon_title")} lead={tr("m.home_icon_lead")}>
        <ol className="m-steps">
          <li>{tr("m.home_icon_share")}</li>
          <li>{tr("m.home_icon_add")}</li>
          <li>{tr("m.home_icon_open")}</li>
        </ol>
        <Btn onClick={() => setIcon(false)}>{tr("m.home_icon_skip")}</Btn>
      </Step>
    );
  if (found)
    return (
      <Step
        title={found.who.display_name}
        lead={tr("m.code_personal", { store: found.who.store_name })}
        onBack={() => {
          setFound(null);
          setError(null);
          setCode("");
        }}
      >
        <div className="uk-card uk-form-card">
          <OwnPinForm busy={busy} error={error} last={false} onDone={(pin) => void connect(found.link, pin)} />
        </div>
      </Step>
    );
  return (
    <Step title={tr("m.register_title")} lead={tr(shop ? "m.code_enter" : "m.code_scan_lead")}>
      {safari && <p className="m-note">{tr("m.icon_first")}</p>}
      {error && <Failed text={error} />}
      {shop && (
        <CodeBoxes
          value={code}
          busy={busy}
          onChange={(v) => {
            if (busy) return;
            setCode(v);
            if (v) setError(null);
            if (v.length === LENGTH) void check({ shop, code: v });
          }}
        />
      )}
      <div className="m-entry__whose">
        <Btn kind={shop ? "soft" : "main"} icon="barcode" disabled={busy} onClick={() => setScan(true)}>
          {tr("m.code_scan")}
        </Btn>
        <Btn disabled={busy} onClick={onOwner}>
          {tr("m.enter_as_owner")}
        </Btn>
        {canCreate && (
          <Btn disabled={busy} onClick={onCreate}>
            {tr("app.create_store")}
          </Btn>
        )}
      </div>
      {scan && (
        <CodeScanner
          title={tr("m.code_scan")}
          onClose={() => setScan(false)}
          onCode={(text) => {
            setScan(false);
            const typed = text.replace(/\s/g, "");
            const link = readLink(text) ?? (shop && /^\d{6}$/.test(typed) ? { shop, code: typed } : null);
            if (link) void check(link);
            else setError(tr("m.code_not_ours"));
          }}
        />
      )}
    </Step>
  );
}

/** Шесть клеток под код: набирают в одно невидимое поле поверх них, клавиатура — самого телефона. */
function CodeBoxes({ value, busy, onChange }: { value: string; busy: boolean; onChange: (v: string) => void }) {
  return (
    <div className="m-code" aria-busy={busy}>
      {Array.from({ length: LENGTH }, (_, i) => (
        <span key={i} aria-hidden="true" data-next={i === value.length || undefined}>
          {value[i]}
        </span>
      ))}
      <input aria-label={tr("m.code_label")} inputMode="numeric" autoComplete="off" value={value} readOnly={busy} onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, LENGTH))} />
    </div>
  );
}
