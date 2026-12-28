import { useEffect, useState } from "react";
import { Banner, Button, Dialog, PHONE_PLACEHOLDER, QrCode, QrPoster, Segmented, Skeleton, TextField, copyText, openWhatsApp, phoneError, phoneText } from "@retail/ui-kit";
import { api, type SignupInvite as Invite } from "../../api/client";
import { prefs } from "../../app/prefs";
import { tr } from "../../i18n";
import { PrintExport } from "../print/PrintExport";
import { signupLink } from "./customerModel";

/** «Табличка с QR регистрации» (ТЗ, печатные формы): лист A4 или A5 на кассу. */
export function SignupPoster({ session, storeName, invite, onError, onClose }: { session: string; storeName: string; invite: Invite; onError: (m: string) => void; onClose: () => void }) {
  const link = signupLink(invite, "qr");
  const poster = (size: "A4" | "A5") => ({
    key: `signup-${size.toLowerCase()}`,
    title: tr("customers.poster_size", { size }),
    fileName: `${tr("customers.poster")} ${size}`,
    size,
    poster: (
      <QrPoster size={size} store={storeName} logo={prefs.storeLogo()?.data} title={tr("customers.poster_title")} qr={<QrCode text={link} label={tr("customers.qr_label")} />} text={tr("customers.poster_text")} link={link.split("?")[0]} />
    ),
  });
  return <PrintExport session={session} storeName={storeName} title={tr("customers.poster")} subtitle={storeName} forms={[poster("A4"), poster("A5")]} onError={onError} onClose={onClose} />;
}

/** Поле со ссылкой и кнопка «Скопировать»; система не дала — ссылка выделена, её копируют вручную. */
export function LinkCopy({ id, link, label }: { id?: string; link: string; label?: string }) {
  const [state, setState] = useState<"" | "done" | "manual">("");
  return (
    <span className="uk-copy">
      <input id={id} className="uk-fp__input" readOnly value={link} aria-label={label ?? tr("customers.link")} onFocus={(e) => e.target.select()} />
      <Button variant="secondary" onClick={() => void copyText(link).then((ok) => setState(ok ? "done" : "manual"))}>
        {state === "done" ? tr("customers.copied") : tr("customers.copy")}
      </Button>
      {state === "manual" && <span role="alert">{tr("customers.copy_failed")}</span>}
    </span>
  );
}

/** Регистрация закрыта, пока владелец не сохранил правила программы. */
export function SignupClosed({ canSettings }: { canSettings: boolean }) {
  return (
    <Banner kind="warn">
      {tr("customers.closed")} {canSettings && <a href="#/settings/customers">{tr("customers.open_settings")}</a>}
    </Banner>
  );
}

/**
 * «Пригласить покупателя» (макет Customers): «По QR-коду» — код на экране и табличка, «По ссылке» — WhatsApp или
 * «Скопировать». Анкету покупатель заполняет сам, поэтому полей покупателя здесь нет.
 */
export function InviteDialog({ session, storeName, by, canSettings, onClose }: { session: string; storeName: string; by: "qr" | "link"; canSettings: boolean; onClose: () => void }) {
  const [tab, setTab] = useState(by);
  const [invite, setInvite] = useState<Invite | null>(null);
  const [phone, setPhone] = useState("");
  const [phoneErr, setPhoneErr] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [poster, setPoster] = useState(false);
  useEffect(() => {
    let live = true;
    api
      .signupInvite(session)
      .then((i) => live && setInvite(i))
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : tr("customers.invite_failed")));
    return () => {
      live = false;
    };
  }, [session]);
  if (poster && invite) return <SignupPoster session={session} storeName={storeName} invite={invite} onError={setError} onClose={() => setPoster(false)} />;
  const send = () => {
    const bad = phone.trim() ? phoneError(phone) : tr("customers.enter_phone");
    setPhoneErr(bad);
    if (bad || !invite) return;
    void openWhatsApp(phoneText(phone).replace(/\D/g, ""), invite.message.replace(tr("customers.link_token"), signupLink(invite, "link"))).catch(() => setError(tr("pos.whatsapp_open_failed")));
  };
  return (
    <Dialog title={tr("customers.invite")} onClose={onClose}>
      <div className="uk-invite">
        <span className="uk-invite__note">{tr("customers.invite_lead")}</span>
        <Segmented
          label={tr("customers.invite")}
          value={tab}
          options={[
            ["qr", tr("customers.by_qr")],
            ["link", tr("customers.by_link")],
          ]}
          onChange={setTab}
          noDirty
        />
        {error && <Banner kind="error">{error}</Banner>}
        {!invite ? (
          !error && <Skeleton />
        ) : !invite.open ? (
          <SignupClosed canSettings={canSettings} />
        ) : tab === "qr" ? (
          <>
            <span className="uk-qr-box">
              <QrCode text={signupLink(invite, "qr")} label={tr("customers.qr_label")} />
            </span>
            <span className="uk-invite__note">{tr("customers.qr_hint")}</span>
          </>
        ) : (
          <>
            <TextField
              label={tr("customers.whatsapp")}
              inputMode="tel"
              placeholder={PHONE_PLACEHOLDER}
              value={phone}
              error={phoneErr ?? undefined}
              onChange={(e) => {
                setPhone(phoneText(e.target.value));
                setPhoneErr(null);
              }}
            />
            <Button variant="secondary" onClick={send}>
              {tr("customers.send_whatsapp")}
            </Button>
            <LinkCopy link={signupLink(invite, "link")} />
            <span className="uk-invite__note">{tr("customers.link_hint")}</span>
          </>
        )}
      </div>
      <div className="uk-dialog__actions">
        <Button variant="secondary" onClick={onClose}>
          {tr("kit.close")}
        </Button>
        {invite?.open && tab === "qr" && (
          <Button variant="primary" onClick={() => setPoster(true)}>
            {tr("customers.print_poster")}
          </Button>
        )}
      </div>
    </Dialog>
  );
}
