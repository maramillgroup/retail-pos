import { useEffect, useRef, useState } from "react";
import { Banner, Button, ConfirmDialog, Dialog, QrCode, Skeleton } from "@retail/ui-kit";
import { api, RequestError, type PhoneCode, type StoreDevice } from "../../api/client";
import { phonePageLink } from "../../app/phoneLink";
import { tr } from "../../i18n";

/** Как часто смотреть, не подключился ли телефон, мс. */
const LOOK_EVERY = 3000;

/** Личные телефоны сотрудника: компьютер тоже бывает личным, но кодом его не подключают. */
export const phonesOf = (devices: StoreDevice[], user: string) => devices.filter((d) => d.owner_user_id === user && ["ios", "android"].includes(d.platform));

/**
 * «Подключить телефон» (ADR-0117): PIN-код, затем QR-код и 6 цифр на 10 минут. Телефон подключился — окно закрывается
 * само. Закрыли окно — код действует дальше: сотрудник может ещё ставить значок на экран «Домой».
 */
export function PhoneCodeDialog({ session, user, name, onConnected, onClose }: { session: string; user: string; name: string; onConnected: () => void; onClose: () => void }) {
  const [code, setCode] = useState<PhoneCode | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [old, setOld] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const known = useRef<Set<string> | null>(null);
  const done = useRef(onConnected);
  done.current = onConnected;
  useEffect(() => {
    if (!code) return;
    let live = true;
    phonePageLink().then(
      (l) => live && setLink(`${l}#c=${code.code}`),
      (e: unknown) => live && setError(e instanceof RequestError ? e.message : tr("app.data_load_failed")),
    );
    const look = async () => {
      // Не ответили — посмотрим в следующий раз: код показан и действует.
      const phones = await api.devices(session).then((all) => phonesOf(all, user), () => null);
      if (!live || !phones) return;
      const before = (known.current ??= new Set(phones.map((d) => d.device_id)));
      if (phones.some((d) => !before.has(d.device_id))) done.current();
    };
    void look();
    const every = window.setInterval(() => void look(), LOOK_EVERY);
    const end = window.setTimeout(() => setOld(true), code.minutes * 60_000);
    return () => {
      live = false;
      window.clearInterval(every);
      window.clearTimeout(end);
    };
  }, [code, session, user]);
  if (!code)
    return (
      <ConfirmDialog
        variant="pin"
        anyone
        right="settings.devices"
        title={tr("staff.phone_connect")}
        text={tr("staff.phone_connect_text", { name })}
        okLabel={tr("staff.phone_show_code")}
        danger={false}
        onConfirm={async (confirmation) => {
          known.current = new Set(phonesOf(await api.devices(session), user).map((d) => d.device_id));
          setOld(false);
          setLink(null);
          setCode(await api.phoneCode(session, user, confirmation));
        }}
        onClose={onClose}
      />
    );
  const cancel = async () => {
    try {
      await api.cancelPhoneCode(session, user);
      onClose();
    } catch (e) {
      setError(e instanceof RequestError ? e.message : tr("common.save_failed"));
    }
  };
  return (
    <Dialog title={tr("staff.phone_of", { name })} onClose={onClose}>
      <div className="uk-invite uk-invite--center">
        {error && <Banner kind="error">{error}</Banner>}
        {old ? (
          <Banner kind="warn">{tr("staff.phone_code_old")}</Banner>
        ) : (
          <>
            <span className="uk-invite__note">{tr("staff.phone_scan")}</span>
            {link ? (
              <span className="uk-qr-box">
                <QrCode text={link} label={tr("settings.phone_connect_qr")} />
              </span>
            ) : (
              !error && <Skeleton />
            )}
            <output className="uk-dialog__code" aria-label={tr("staff.phone_code")}>
              {`${code.code.slice(0, 3)} ${code.code.slice(3)}`}
            </output>
            <span className="uk-invite__note">{tr("staff.phone_code_minutes", { n: code.minutes })}</span>
          </>
        )}
      </div>
      <div className="uk-dialog__actions">
        {old ? (
          <Button variant="secondary" onClick={() => setCode(null)}>
            {tr("staff.phone_new_code")}
          </Button>
        ) : (
          <Button variant="secondary" onClick={() => void cancel()}>
            {tr("staff.phone_cancel_code")}
          </Button>
        )}
        <Button variant="primary" onClick={onClose}>
          {tr("kit.close")}
        </Button>
      </div>
    </Dialog>
  );
}
