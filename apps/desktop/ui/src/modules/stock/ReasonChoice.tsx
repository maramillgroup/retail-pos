import { PanelRow, PanelSection, Pill } from "@retail/ui-kit";
import type { ReasonView } from "../../api/client";
import { tr } from "../../i18n";
import { reasonTitle } from "./kinds";

/** Одна причина на несколько товаров; `own` — поле «Другое» своими словами. */
export function ReasonChoice({ choices, value, error, own, onChange }: { choices: ReasonView[]; value: string; error?: string; own?: { text: string; error?: string; onChange: (v: string) => void }; onChange: (id: string) => void }) {
  return (
    <PanelSection title={tr("kit.reason")}>
      <div className="uk-wo-reasons" role="radiogroup" aria-label={tr("kit.reason")} data-field-error={error ? "" : undefined}>
        {choices.map((r) => (
          <Pill radio key={r.id} selected={value === r.id} onClick={() => onChange(r.id)}>
            {reasonTitle(r.name)}
          </Pill>
        ))}
      </div>
      {error && (
        <span className="uk-sp__err uk-sp__err--block" role="alert">
          {error}
        </span>
      )}
      {own && (
        <PanelRow label={tr("writeoff.own_reason")} required error={own.error}>
          {(id) => <input id={id} maxLength={200} value={own.text} onChange={(e) => own.onChange(e.target.value)} />}
        </PanelRow>
      )}
    </PanelSection>
  );
}
