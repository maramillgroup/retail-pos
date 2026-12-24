import { tr } from "../../i18n";

/** «Откуда» оплачен расход (ADR-0067, вопрос 162). */
export const METHODS: [string, string][] = [
  ["cash", tr("money.method_cash")],
  ["own", tr("money.method_own")],
  ["bank", tr("money.method_bank")],
];

export const methodText = (m: string | null) => METHODS.find(([k]) => k === m)?.[1] ?? "—";
