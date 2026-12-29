import { useCallback } from "react";
import { currencySign, ErrorBanner, priceDecimals, SettingPick, SettingsGroup, Skeleton, type NumberSettings, type SettingOption } from "@retail/ui-kit";
import { api } from "../../api/client";
import { tr } from "../../i18n";
import { useSetting } from "./useSetting";

/** Шаг округления в тиынах — подписью в валюте магазина. */
const STEPS = (): SettingOption[] => ["100", "1000", "10000"].map((v): SettingOption => [v, tr("settings.round_to", { step: `${Number(v) / 100} ${currencySign()}` })]);
/** Знаки после запятой, 0–2, — сразу примером числа (замечание 310, ADR-0086 п. 8). */
const PRICES = (): SettingOption[] => ["12 500", "12 500,5", "12 500,50"].map((v, i): SettingOption => [String(i), `${v} ${currencySign()}`]);
const PERCENTS: SettingOption[] = ["12", "12,5", "12,55"].map((v, i): SettingOption => [String(i), `${v} %`]);

/** «Числа и округление» (ADR-0033): знаки в ценах и процентах, шаг цены по проценту. Общие для магазина. */
export function NumbersCard({ session, onNumbers }: { session: string; onNumbers: (n: NumberSettings) => void }) {
  const load = useCallback(() => api.numbers(session), [session]);
  const save = useCallback(
    async (n: NumberSettings) => {
      const x = await api.saveNumbers(session, n);
      onNumbers(x);
      return x;
    },
    [session, onNumbers],
  );
  const { value: n, error, reload, put } = useSetting(load, save);
  return (
    <SettingsGroup title={tr("settings.numbers_rounding")} hint={tr("settings.for_all_computers")}>
      {error && <ErrorBanner message={error} onRetry={() => void reload()} />}
      {!n ? (
        !error && <Skeleton />
      ) : (
        <>
          <SettingPick
            name={tr("settings.price_decimals")}
            value={String(priceDecimals(n))}
            options={PRICES()}
            hint={tr("settings.price_decimals_hint")}
            onSave={(v) => put({ tiyn: v !== "0", price_decimals: Number(v) })}
          />
          <SettingPick name={tr("settings.percent_decimals")} value={String(n.percent_decimals)} options={PERCENTS} hint={tr("settings.percent_decimals_hint")} onSave={(v) => put({ percent_decimals: Number(v) })} />
          <SettingPick name={tr("settings.price_rounding")} value={String(n.revalue_step)} options={STEPS()} hint={tr("settings.price_rounding_hint")} onSave={(v) => put({ revalue_step: Number(v) })} />
        </>
      )}
    </SettingsGroup>
  );
}
