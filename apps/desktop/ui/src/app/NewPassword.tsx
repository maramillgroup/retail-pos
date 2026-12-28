import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import { FormSteps, PasswordField } from "@retail/ui-kit";
import { tr } from "../i18n";

/**
 * Новый пароль на одном экране (ADR-0118): первое поле — старый пароль или код из письма, затем новый и повтор. Шаги
 * показаны сверху, ошибка — у своего поля.
 */
export type PasswordStep = "first" | "next" | "again";
export type PasswordValues = Record<PasswordStep, string>;
export const NO_PASSWORD: PasswordValues = { first: "", next: "", again: "" };

export function NewPassword({ step, first, value, onChange, problem }: { /** Название первого шага: «Старый», «Код». */ step: string; first: (props: ComponentProps<"input">) => ReactNode; value: PasswordValues; onChange: (v: PasswordValues) => void; problem: { at: PasswordStep; text: string } | null }) {
  const box = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const at = (i: number, key: PasswordStep) => ({ value: value[key], onFocus: () => setActive(i), onChange: (e: { target: { value: string } }) => onChange({ ...value, [key]: e.target.value }), required: true });
  const error = (key: PasswordStep) => (problem?.at === key ? problem.text : null);
  return (
    <div className="uk-newpass" ref={box}>
      <FormSteps steps={[step, tr("app.step_new"), tr("app.step_again")]} at={active} onStep={(i) => box.current?.querySelectorAll("input")[i]?.focus()} />
      {first({ ...at(0, "first"), autoFocus: true })}
      <PasswordField label={tr("settings.password_new")} autoComplete="new-password" error={error("next")} {...at(1, "next")} />
      <PasswordField label={tr("settings.password_again")} autoComplete="new-password" error={error("again")} {...at(2, "again")} />
    </div>
  );
}
