import { useCallback, useState } from "react";
import {
  Button,
  ErrorBanner,
  SettingHint,
  SettingLine,
  SettingPick,
  SettingsColumns,
  SettingsGroup,
  SettingsScreen,
  SettingSwitch,
  SettingText,
  Skeleton,
  useLeaveGuard,
  type SettingOption,
} from "@retail/ui-kit";
import { api, type CustomerSettings, type CustomerSettingsView, type FormField } from "../../api/client";
import { tr } from "../../i18n";
import { LinkCopy, SignupPoster } from "../sales/SignupInvite";
import { rulesVersion, signupLink } from "../sales/customerModel";
import { SalesCard } from "./SalesCard";
import { SettingsTabs } from "./tabs";
import { changed, useSetting } from "./useSetting";

const OFF: FormField = { ask: false, required: false };
const ASK: SettingOption[] = [
  ["no", tr("customers.do_not_ask")],
  ["ask", tr("customers.optional")],
  ["must", tr("customers.required")],
];
const askOf = (f: FormField) => (f.required ? "must" : f.ask ? "ask" : "no");
const fieldOf = (v: string): FormField => ({ ask: v !== "no", required: v === "must" });
const KEEP: SettingOption[] = [
  ["", tr("customers.keep_forever")],
  ["36", tr("customers.keep_3")],
  ["60", tr("customers.keep_5")],
];

/**
 * «Настройки › Продажи и покупатели» (ТЗ 9.9; ADR-0066, 0080, 0086, 0112): кому засчитываются продажи, анкета, согласия, срок хранения, ссылка и QR-код сохраняются сразу.
 * Текст правил — отдельной кнопкой: новый текст становится новой версией, а первый открывает регистрацию.
 */
export function CustomersPage({ session, storeName, roles }: { session: string; storeName: string; roles: boolean }) {
  const load = useCallback(() => api.customerSettings(session), [session]);
  const save = useCallback((v: CustomerSettingsView, was: CustomerSettingsView) => api.saveCustomerSettings(session, { ...changed(was.settings, v.settings), keep_rules: true }), [session]);
  const { value: view, error, reload, put, run } = useSetting(load, save);
  const [poster, setPoster] = useState(false);
  const [posterError, setPosterError] = useState<string | null>(null);
  // Правила: набранный текст, пока его не сохранили кнопкой.
  const [rules, setRules] = useState<string | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [rulesError, setRulesError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const s = view?.settings;
  const edited = rules !== null && rules !== s?.rules_text;
  useLeaveGuard(edited);
  const set = (p: Partial<CustomerSettings>) => put((cur) => ({ settings: { ...cur.settings, ...p } }));
  const publish = async () => {
    setBusy(true);
    const failed = await run((cur) => api.saveCustomerSettings(session, { rules_text: rules ?? cur.settings.rules_text, keep_rules: false }));
    setRulesError(failed);
    if (failed === null) setRules(null);
    setBusy(false);
  };
  const ask = (key: string, name: string, f: FormField, change: (f: FormField) => Promise<string | null>, hint?: string) => (
    <SettingPick key={key} name={name} value={askOf(f)} options={ASK} hint={hint} onSave={(v) => change(fieldOf(v))} />
  );
  return (
    <SettingsScreen tabs={<SettingsTabs current="customers" company roles={roles} />}>
      {error && <ErrorBanner message={error} onRetry={() => void reload()} />}
      {posterError && <ErrorBanner message={posterError} />}
      <SettingsColumns
        left={
          <>
            <SalesCard session={session} />
            {!s || !view ? (
              !error && <Skeleton />
            ) : (
              <SettingsGroup title={tr("customers.form")} hint={tr("customers.form_lead")}>
                <SettingLine name={tr("suppliers.phone")} summary={tr("customers.always_required")}>
                  <SettingHint>{tr("customers.phone_note")}</SettingHint>
                </SettingLine>
                <SettingLine name={tr("staff.first_name")} summary={tr("customers.always_required")} />
                {ask("last", tr("staff.last_name"), s.last_name, (last_name) => set({ last_name }))}
                {ask("birth", tr("staff.birth_date"), s.birth_date, (birth_date) => set({ birth_date }), tr("customers.birth_note"))}
                {view.scales.map((x) => ask(x.id, tr("customers.size_of", { scale: x.name }), s.sizes[x.id] ?? OFF, (f) => set({ sizes: { ...s.sizes, [x.id]: f } })))}
                {ask("city", tr("customers.city"), s.city, (city) => set({ city }))}
                {ask("email", tr("customers.email"), s.email, (email) => set({ email }))}
                {ask("prefs", tr("customers.preferences"), s.preferences, (preferences) => set({ preferences }))}
              </SettingsGroup>
            )}
          </>
        }
        right={
          s && view && (
            <>
              <SettingsGroup title={tr("customers.rules_and_consent")} hint={tr("customers.rules_lead")}>
                <SettingLine
                  name={tr("customers.rules")}
                  open={rulesOpen}
                  onToggle={() => setRulesOpen(!rulesOpen)}
                  summary={s.rules_version === null ? tr("customers.rules_draft") : tr("customers.rules_from", { version: rulesVersion(s.rules_version) })}
                >
                  <textarea
                    className="uk-sp__textarea"
                    aria-label={tr("customers.rules")}
                    rows={12}
                    maxLength={20000}
                    value={rules ?? s.rules_text}
                    onChange={(e) => {
                      setRules(e.target.value);
                      setRulesError(null);
                    }}
                  />
                  {rulesError && (
                    <p className="uk-set-err" role="alert">
                      {rulesError}
                    </p>
                  )}
                  <span className="uk-set-acts">
                    <Button variant="secondary" disabled={!edited || busy} onClick={() => setRules(null)}>
                      {tr("customers.revert")}
                    </Button>
                    {/* Черновик можно сохранить и без правок: с этого начинается регистрация. */}
                    <Button variant="primary" disabled={(!edited && s.rules_version !== null) || busy} onClick={() => void publish()}>
                      {s.rules_version === null ? tr("customers.publish") : tr("customers.save_rules")}
                    </Button>
                  </span>
                  <SettingHint>{s.rules_version === null ? tr("customers.rules_draft_hint") : tr("customers.rules_hint")}</SettingHint>
                </SettingLine>
                <SettingLine name={tr("customers.pd_consent")} summary={tr("customers.pd_consent_hint")} />
                <SettingSwitch name={tr("customers.ask_marketing")} hint={tr("customers.ask_marketing_hint")} on={s.marketing} onSave={(marketing) => set({ marketing })} />
                <SettingPick
                  name={tr("customers.keep")}
                  value={s.retention_months === null ? "" : String(s.retention_months)}
                  options={KEEP}
                  hint={tr("customers.keep_hint")}
                  warning={view.rules_fix && rules === null ? tr("customers.keep_mismatch") : null}
                  onSave={(v) => set({ retention_months: v ? Number(v) : null })}
                />
                {/* Исправленный текст открывается в правилах: новую версию сохраняет владелец (замечание 595). */}
                {view.rules_fix && rules === null && (
                  <span className="uk-set-acts">
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setRules(view.rules_fix);
                        setRulesOpen(true);
                      }}
                    >
                      {tr("customers.keep_fix")}
                    </Button>
                  </span>
                )}
              </SettingsGroup>
              <SettingsGroup title={tr("customers.invitation")} hint={tr("customers.qr_and_link")}>
                <SettingLine name={tr("customers.link")} summary={view.invite.open ? signupLink(view.invite, "link") : tr("customers.link_closed")}>
                  {view.invite.open && <LinkCopy link={signupLink(view.invite, "link")} />}
                </SettingLine>
                <SettingText
                  name={tr("customers.message")}
                  value={s.signup_message}
                  rows={3}
                  maxLength={500}
                  hint={tr("customers.message_hint")}
                  onSave={(signup_message) => set({ signup_message })}
                />
                <SettingLine name={tr("customers.poster")} summary={view.invite.open ? tr("customers.poster_ready") : tr("customers.link_closed")}>
                  {view.invite.open && (
                    <span className="uk-set-acts">
                      <Button variant="secondary" onClick={() => setPoster(true)}>
                        {tr("customers.print_qr")}
                      </Button>
                    </span>
                  )}
                </SettingLine>
              </SettingsGroup>
            </>
          )
        }
      />
      {poster && view && <SignupPoster session={session} storeName={storeName} invite={view.invite} onError={setPosterError} onClose={() => setPoster(false)} />}
    </SettingsScreen>
  );
}
