import { useState } from "react";
import { Checkbox, CountedInput, DateField, FormPanel, PHONE_PLACEHOLDER, PanelRow, SelectBox, dateError, dmy, formatPhone, parseDmy, phoneError, phoneText, scrollToFirstError, todayIso } from "@retail/ui-kit";
import { api, type Confirmation, type CustomerView } from "../../api/client";
import { ActionConfirm } from "../../app/security";
import { tr } from "../../i18n";

const BIRTH_FROM = 1900;

/**
 * «Изменить покупателя» (макет CustomerView): телефон и дату рождения меняет владелец, с PIN-кодом; согласие на
 * рассылку можно только снять — даёт его сам покупатель на странице регистрации.
 */
export function CustomerPanel({ session, view, canPrivate, onSaved, onClose }: { session: string; view: CustomerView; canPrivate: boolean; onSaved: () => void; onClose: () => void }) {
  const c = view.customer;
  const [initial] = useState(() => ({
    last: c.last_name ?? "",
    first: c.first_name,
    phone: formatPhone(c.phone),
    birth: c.birth_date ? dmy(c.birth_date) : "",
    city: view.city ?? "",
    email: view.email ?? "",
    note: view.preferences ?? "",
    sizes: c.sizes,
    marketing: c.marketing,
  }));
  const [f, setF] = useState(initial);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(false);
  const today = todayIso();
  const set = (p: Partial<typeof f>) => {
    setF((x) => ({ ...x, ...p }));
    setErrs((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !(k in p))));
  };
  const birthError = (v: string) => dateError(v, BIRTH_FROM) ?? ((parseDmy(v, BIRTH_FROM) ?? "") > today ? tr("staff.birth_future") : null);
  const send = async (confirmation: Confirmation | null) => {
    await api.updateCustomer(session, c.id, {
      first_name: f.first.trim(),
      last_name: f.last.trim() || null,
      // Не менялись — уходят как были: другая запись того же номера не должна просить PIN-код.
      phone: f.phone === initial.phone ? c.phone : phoneText(f.phone),
      birth_date: f.birth === initial.birth ? c.birth_date : parseDmy(f.birth, BIRTH_FROM) || null,
      sizes: f.sizes,
      city: f.city.trim() || null,
      email: f.email.trim() || null,
      preferences: f.note.trim() || null,
      marketing: f.marketing,
      confirmation,
    });
    onSaved();
  };
  const save = async () => {
    setError(null);
    const bad: Record<string, string | null> = {
      first: f.first.trim() ? null : tr("staff.enter_first_name"),
      phone: f.phone.trim() ? phoneError(f.phone) : tr("customers.enter_phone"),
      birth: birthError(f.birth),
    };
    const e = Object.fromEntries(Object.entries(bad).filter((x): x is [string, string] => x[1] !== null));
    setErrs(e);
    if (Object.keys(e).length > 0) return scrollToFirstError();
    if (f.phone !== initial.phone || f.birth !== initial.birth) return setAsk(true);
    setBusy(true);
    try {
      await send(null);
    } catch (x) {
      setError(x instanceof Error ? x.message : tr("common.save_failed"));
      setBusy(false);
    }
  };
  const locked = canPrivate ? undefined : tr("customers.owner_only");
  return (
    <>
      <FormPanel place="page" title={tr("customers.edit_title")} subtitle={[c.last_name, c.first_name].filter(Boolean).join(" ")} onClose={onClose} dirty={JSON.stringify(f) !== JSON.stringify(initial)} primary={{ label: tr("kit.save"), disabled: busy, onClick: () => void save() }} error={error}>
        <PanelRow label={tr("staff.last_name")} wide>
          {(id) => <CountedInput id={id} value={f.last} maxLength={60} onChange={(v) => set({ last: v })} />}
        </PanelRow>
        <PanelRow label={tr("staff.first_name")} wide required error={errs.first}>
          {(id) => <CountedInput id={id} value={f.first} maxLength={60} onChange={(v) => set({ first: v })} />}
        </PanelRow>
        <PanelRow label={tr("suppliers.phone")} wide required error={errs.phone} hint={locked} check={() => phoneError(f.phone)}>
          {(id) => <input id={id} inputMode="tel" placeholder={PHONE_PLACEHOLDER} value={f.phone} disabled={!canPrivate} onChange={(e) => set({ phone: phoneText(e.target.value) })} />}
        </PanelRow>
        <PanelRow label={tr("staff.birth_date")} wide error={errs.birth} hint={canPrivate ? tr("customers.birth_hint") : locked} check={() => birthError(f.birth)}>
          {(id) => (canPrivate ? <DateField id={id} max={today} minYear={BIRTH_FROM} value={f.birth} onChange={(v) => set({ birth: v })} /> : <input id={id} value={f.birth || "—"} disabled readOnly />)}
        </PanelRow>
        {view.scales.map((s) => (
          <PanelRow key={s.id} label={tr("customers.size_of", { scale: s.name })} wide>
            {(id) => (
              <SelectBox id={id} value={f.sizes[s.id] ?? ""} onChange={(e) => set({ sizes: { ...f.sizes, [s.id]: e.target.value } })}>
                <option value="">{tr("common.not_specified_m")}</option>
                {s.values.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </SelectBox>
            )}
          </PanelRow>
        ))}
        <PanelRow label={tr("customers.city")} wide>
          {(id) => <CountedInput id={id} value={f.city} maxLength={60} onChange={(v) => set({ city: v })} />}
        </PanelRow>
        <PanelRow label={tr("customers.email")} wide>
          {(id) => <input id={id} inputMode="email" maxLength={254} value={f.email} onChange={(e) => set({ email: e.target.value })} />}
        </PanelRow>
        <label className="uk-set-chk">
          <Checkbox label={tr("customers.marketing")} checked={f.marketing} disabled={!c.marketing} onChange={() => set({ marketing: !f.marketing })} />
          {tr("customers.marketing")}
        </label>
        <p className="uk-card-flds__note">{tr("customers.marketing_hint")}</p>
        <PanelRow label={tr("customers.note")} wide>
          {(id) => <textarea id={id} rows={3} maxLength={500} value={f.note} onChange={(e) => set({ note: e.target.value })} />}
        </PanelRow>
      </FormPanel>
      {ask && <ActionConfirm group="customer_private" title={tr("customers.private_question")} text={tr("customers.private_text")} okLabel={tr("kit.save")} danger={false} onConfirm={(by) => send(by)} onClose={() => setAsk(false)} />}
    </>
  );
}
