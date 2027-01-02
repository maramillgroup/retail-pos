import { tr } from "../../i18n";

/** «Источник оплаты» расхода (ADR-0067, вопрос 162). */
export const METHODS: [string, string][] = [
  ["cash", tr("money.method_cash")],
  ["own", tr("money.method_own")],
  ["bank", tr("money.method_bank")],
];

/** Коротко — для переключателя на телефоне. */
export const METHODS_SHORT: [string, string][] = [
  ["cash", tr("pos.name")],
  ["own", tr("money.method_own_short")],
  ["bank", tr("money.method_bank_short")],
];

export const methodText = (m: string | null) => METHODS.find(([k]) => k === m)?.[1] ?? "—";
