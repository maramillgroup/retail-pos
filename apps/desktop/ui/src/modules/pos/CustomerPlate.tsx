import { useState } from "react";
import { PHONE_PLACEHOLDER, PosButton, PosCard, PosError, PosField, PosItem, PosLabel, PosModal, PosNote, QrCode, phoneText } from "@retail/ui-kit";
import { api, type CustomerFound, type SignupInvite } from "../../api/client";
import { tr } from "../../i18n";
import { birthdayText, customerName, rulesLink, signupLink } from "../sales/customerModel";

/** «•• 56 78 · день рождения 20 ноября · Обувь: 37»: номер целиком касса не показывает. */
const about = (c: CustomerFound) =>
  [
    c.phone_tail && tr("pos.customer_tail", { tail: c.phone_tail.replace(/^(\d\d)(\d\d)$/, "$1 $2") }),
    c.birthday && tr("customers.birthday_on", { date: birthdayText(c.birthday) }),
    ...c.sizes.map((s) => `${s.scale}: ${s.value}`),
  ]
    .filter(Boolean)
    .join(" · ");

/**
 * Плашка «Покупатель» в чеке (макет RMK; ТЗ §4.4, ADR-0066): поиск по телефону, найденный — с «Убрать»; не найден или
 * не принял новые правила — QR-код, который покупатель сканирует своим телефоном.
 */
export function CustomerPlate({
  session,
  customer,
  onPick,
  onError,
}: {
  session: string;
  customer: CustomerFound | null;
  onPick: (c: CustomerFound | null) => void;
  /** Текст ошибки; `null` — сеанс закрыт, касса уже на экране входа. */
  onError: (e: unknown, fallback: string) => string | null;
}) {
  const [phone, setPhone] = useState("");
  const [found, setFound] = useState<CustomerFound[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [qr, setQr] = useState<{ invite: SignupInvite; rules: boolean } | null>(null);
  const pick = (c: CustomerFound | null) => {
    setPhone("");
    setFound(null);
    setError(null);
    onPick(c);
  };
  const find = async () => {
    if (busy) return;
    if (phone.replace(/\D/g, "").length < 4) return setError(tr("pos.customer_phone_short"));
    setBusy(true);
    setError(null);
    try {
      const list = await api.findCustomers(session, phone);
      if (list.length === 1) pick(list[0]);
      else setFound(list);
    } catch (e) {
      setError(onError(e, tr("pos.customer_find_failed")));
    } finally {
      setBusy(false);
    }
  };
  const showQr = async (rules: boolean) => {
    setError(null);
    try {
      const invite = await api.signupInvite(session);
      if (!invite.open) return setError(tr("pos.signup_closed"));
      setQr({ invite, rules });
    } catch (e) {
      setError(onError(e, tr("customers.invite_failed")));
    }
  };
  const closeQr = () => {
    const rules = qr?.rules;
    setQr(null);
    // Покупатель мог принять правила, пока код был на экране.
    if (rules && customer) void api.foundCustomer(session, customer.id).then(onPick, () => undefined);
  };
  return (
    <PosCard label={tr("sales.customer")}>
      <PosLabel>{tr("sales.customer")}</PosLabel>
      {customer ? (
        <>
          <div className="uk-rmk__cust">
            <span className="uk-rmk__cust-text">
              <b>{customerName(customer)}</b>
              <small>{about(customer)}</small>
            </span>
            <PosButton kind="plain" small onClick={() => pick(null)}>
              {tr("kit.remove")}
            </PosButton>
          </div>
          {!customer.rules_accepted && (
            <>
              <PosNote small>{tr("pos.customer_new_rules")}</PosNote>
              <PosButton kind="soft" onClick={() => void showQr(true)}>
                {tr("pos.show_rules_qr")}
              </PosButton>
            </>
          )}
          {error && <PosError>{error}</PosError>}
        </>
      ) : (
        <>
          <div className="uk-rmk__find">
            <PosField
              label={tr("pos.customer_phone")}
              hideLabel
              size={44}
              inputMode="tel"
              autoComplete="off"
              placeholder={PHONE_PLACEHOLDER}
              value={phone}
              error={error}
              onChange={(e) => {
                // «5678» — конец номера, а не «+7 567 8»: маска — когда номер набран почти целиком.
                const v = e.target.value;
                setPhone(v.replace(/\D/g, "").length > 7 ? phoneText(v) : v.replace(/[^\d+ ]/g, ""));
                setFound(null);
                setError(null);
              }}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                void find();
              }}
            />
            <PosButton kind="soft" disabled={busy} onClick={() => void find()}>
              {tr("pos.customer_find")}
            </PosButton>
          </div>
          {found?.length === 0 && (
            <>
              <PosNote small>{tr("pos.customer_not_found", { phone })}</PosNote>
              <PosButton kind="soft" onClick={() => void showQr(false)}>
                {tr("pos.show_signup_qr")}
              </PosButton>
            </>
          )}
          {found && found.length > 1 && found.map((c) => <PosItem key={c.id} title={customerName(c)} sub={about(c)} onOpen={() => pick(c)} />)}
        </>
      )}
      {qr && (
        <PosModal view center title={tr(qr.rules ? "pos.rules_qr_title" : "pos.signup_qr_title")} width={480} onClose={closeQr}>
          <PosNote>{tr(qr.rules ? "pos.rules_qr_text" : "pos.signup_qr_text")}</PosNote>
          <span className="uk-qr-box">
            <QrCode text={qr.rules && customer ? rulesLink(qr.invite, customer.id) : signupLink(qr.invite, "qr")} label={tr("customers.qr_label")} />
          </span>
        </PosModal>
      )}
    </PosCard>
  );
}
