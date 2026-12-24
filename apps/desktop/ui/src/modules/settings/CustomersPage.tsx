import { useEffect, useState } from "react";
import { Button, Checkbox, ErrorBanner, PanelTable, PickList, SettingsCard, SettingsDock, SettingsNote, SettingsRow, SettingsScreen, Skeleton, useLeaveGuard } from "@retail/ui-kit";
import { api, type CustomerSettings, type CustomerSettingsView, type FormField } from "../../api/client";
import { tr } from "../../i18n";
import { LinkCopy, SignupPoster } from "../sales/SignupInvite";
import { rulesVersion, signupLink } from "../sales/customerModel";
import { SettingsTabs } from "./tabs";

const OFF: FormField = { ask: false, required: false };
const KEEP: [string, string][] = [
  ["", tr("customers.keep_forever")],
  ["36", tr("customers.keep_3")],
  ["60", tr("customers.keep_5")],
];

/**
 * «Настройки › Покупатели» (макет SetCustomers, ADR-0066): что спрашивает анкета, правила программы и согласия, срок
 * хранения, ссылка и QR-код. Пока правила не сохранены, регистрация закрыта. Условия скидок — в «Акциях».
 */
export function CustomersPage({ session, storeName, roles }: { session: string; storeName: string; roles: boolean }) {
  const [view, setView] = useState<CustomerSettingsView | null>(null);
  const [s, setS] = useState<CustomerSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [poster, setPoster] = useState(false);
  const adopt = (v: CustomerSettingsView) => {
    setView(v);
    setS(v.settings);
  };
  const load = () => {
    setError(null);
    api
      .customerSettings(session)
      .then(adopt)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : tr("settings.load_failed")));
  };
  useEffect(load, [session]);
  const draftRules = view?.settings.rules_version === null;
  const edited = Boolean(s && view && JSON.stringify(s) !== JSON.stringify(view.settings));
  useLeaveGuard(edited);
  const set = (p: Partial<CustomerSettings>) => {
    setDone(false);
    setS((x) => (x ? { ...x, ...p } : x));
  };
  const save = async () => {
    if (!s) return;
    setBusy(true);
    setError(null);
    try {
      adopt(await api.saveCustomerSettings(session, s));
      setDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("common.save_failed"));
    } finally {
      setBusy(false);
    }
  };
  const row = (key: string, label: string, f: FormField, change: (f: FormField) => void) => ({
    key,
    cells: [
      label,
      <Checkbox key="ask" label={tr("customers.ask_field", { field: label })} checked={f.ask} onChange={() => change(f.ask ? OFF : { ask: true, required: false })} />,
      <Checkbox key="req" label={tr("customers.require_field", { field: label })} checked={f.required} disabled={!f.ask} onChange={() => change({ ask: true, required: !f.required })} />,
    ],
  });
  const always = (key: string, label: string) => ({
    key,
    cells: [
      label,
      <Checkbox key="ask" label={tr("customers.ask_field", { field: label })} checked disabled onChange={() => undefined} />,
      <Checkbox key="req" label={tr("customers.require_field", { field: label })} checked disabled onChange={() => undefined} />,
    ],
  });

  return (
    <SettingsScreen tabs={<SettingsTabs current="customers" company roles={roles} />} lead={tr("customers.settings_lead")}>
      {error && <ErrorBanner message={error} onRetry={view ? undefined : load} />}
      {!s || !view ? (
        !error && <Skeleton />
      ) : (
        <>
          <SettingsCard title={tr("customers.form")}>
            <SettingsNote>{tr("customers.form_lead")}</SettingsNote>
            <PanelTable
              caption={tr("customers.form")}
              columns={[{ title: tr("customers.field") }, { title: tr("customers.ask") }, { title: tr("customers.required") }]}
              rows={[
                always("phone", tr("suppliers.phone")),
                always("first", tr("staff.first_name")),
                row("last", tr("staff.last_name"), s.last_name, (last_name) => set({ last_name })),
                row("birth", tr("staff.birth_date"), s.birth_date, (birth_date) => set({ birth_date })),
                ...view.scales.map((x) => row(x.id, tr("customers.size_of", { scale: x.name }), s.sizes[x.id] ?? OFF, (f) => set({ sizes: { ...s.sizes, [x.id]: f } }))),
                row("city", tr("customers.city"), s.city, (city) => set({ city })),
                row("email", tr("customers.email"), s.email, (email) => set({ email })),
                row("prefs", tr("customers.preferences"), s.preferences, (preferences) => set({ preferences })),
              ]}
            />
            <SettingsNote>{tr("customers.form_note")}</SettingsNote>
          </SettingsCard>
          <SettingsCard title={tr("customers.rules_and_consent")}>
            <SettingsNote>{tr("customers.rules_lead")}</SettingsNote>
            <SettingsRow
              label={draftRules ? tr("customers.rules_draft") : tr("customers.rules_from", { version: rulesVersion(view.settings.rules_version ?? "") })}
              htmlFor="cust-rules"
              hint={draftRules ? tr("customers.rules_draft_hint") : tr("customers.rules_hint")}
              stack
            >
              <textarea id="cust-rules" className="uk-sp__textarea" rows={12} maxLength={20000} value={s.rules_text} onChange={(e) => set({ rules_text: e.target.value })} />
            </SettingsRow>
            <SettingsRow label={tr("customers.pd_consent")} hint={tr("customers.pd_consent_hint")}>
              <Checkbox label={tr("customers.pd_consent")} checked disabled onChange={() => undefined} />
            </SettingsRow>
            <SettingsRow label={tr("customers.ask_marketing")} htmlFor="cust-marketing" hint={tr("customers.ask_marketing_hint")}>
              <Checkbox id="cust-marketing" label={tr("customers.ask_marketing")} checked={s.marketing} onChange={() => set({ marketing: !s.marketing })} />
            </SettingsRow>
            <SettingsRow label={tr("customers.keep")} hint={tr("customers.keep_hint")}>
              <PickList label={tr("customers.keep")} value={s.retention_months === null ? "" : String(s.retention_months)} options={KEEP} onChange={(v) => set({ retention_months: v ? Number(v) : null })} />
            </SettingsRow>
          </SettingsCard>
          <SettingsCard title={tr("customers.qr_and_link")}>
            <SettingsRow label={tr("customers.link")} htmlFor="cust-link" hint={view.invite.open ? undefined : tr("customers.link_closed")}>
              <LinkCopy id="cust-link" link={signupLink(view.invite, "link")} />
            </SettingsRow>
            <SettingsRow label={tr("customers.message")} htmlFor="cust-message" hint={tr("customers.message_hint")} stack>
              <textarea id="cust-message" className="uk-sp__textarea" rows={3} maxLength={500} value={s.signup_message} onChange={(e) => set({ signup_message: e.target.value })} />
            </SettingsRow>
            <SettingsRow label={tr("customers.poster")}>
              <span>
                <Button variant="secondary" disabled={!view.invite.open} onClick={() => setPoster(true)}>
                  {tr("customers.print_qr")}
                </Button>
              </span>
            </SettingsRow>
          </SettingsCard>
          <SettingsDock>
            {done && !edited && <span aria-live="polite">{tr("settings.saved")}</span>}
            <Button variant="secondary" disabled={!edited || busy} onClick={() => setS(view.settings)}>
              {tr("customers.revert")}
            </Button>
            {/* Черновик правил можно сохранить и без правок: с этого начинается регистрация. */}
            <Button variant="primary" disabled={(!edited && !draftRules) || busy} onClick={() => void save()}>
              {draftRules ? tr("customers.publish") : tr("kit.save")}
            </Button>
          </SettingsDock>
          {poster && <SignupPoster session={session} storeName={storeName} invite={view.invite} onError={setError} onClose={() => setPoster(false)} />}
        </>
      )}
    </SettingsScreen>
  );
}
