import { useState } from "react";
import { FormPanel, NumberField, PanelRow, RadioList, moneyRules, numberError, numberField, parseMoneyField, parseNumber, useNumbers } from "@retail/ui-kit";
import { api, RequestError, type EmployeeRight } from "../../api/client";
import { tr } from "../../i18n";
import { RIGHT_MODES, TILL_RIGHTS, discountField, discountRules, type RightMode } from "./model";

/** Действие в кассе у одного сотрудника (ADR-0119): разрешено, с разрешением или запрещено; у возврата и скидки — предел. */
export function RightPanel({
  session,
  user,
  name,
  right,
  owner,
  onSaved,
  onClose,
  onLock,
}: {
  session: string;
  user: string;
  name: string;
  right: EmployeeRight;
  /** Карточка владельца: ему разрешено всё, меняется только предел. */
  owner: boolean;
  onSaved: () => void;
  onClose: () => void;
  onLock: (reason: string | null) => void;
}) {
  const numbers = useNumbers();
  const discount = right.code === "pos.discount.manual";
  const limited = discount || right.code === "pos.return";
  const rules = discount ? discountRules(numbers) : { ...moneyRules(numbers), min: 1 };
  const [start] = useState(() => ({ mode: right.mode as RightMode, max: discount ? discountField(right.max) : numberField(right.max === null ? null : right.max / 100) }));
  const [mode, setMode] = useState(start.mode);
  const [max, setMax] = useState(start.max);
  const [bad, setBad] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const maxError = () => (max.trim() ? numberError(max, rules) : discount ? tr("staff.enter_discount") : null);
  const withMax = limited && mode === "allow";

  const save = async () => {
    const wrong = withMax ? maxError() : null;
    setBad(wrong);
    if (wrong) return;
    setBusy(true);
    setError(null);
    const percent = parseNumber(max, rules);
    const value = !withMax ? null : discount ? percent && Math.round(percent * 100) : parseMoneyField(max, rules);
    try {
      await api.setEmployeeRight(session, user, { code: right.code, mode, max: value });
      onSaved();
    } catch (e) {
      if (e instanceof RequestError && e.status === 401) return onLock(null);
      setError(e instanceof Error ? e.message : tr("common.save_failed"));
      setBusy(false);
    }
  };

  return (
    <FormPanel
      place="window"
      title={TILL_RIGHTS[right.code] ?? right.code}
      subtitle={name}
      onClose={onClose}
      error={error}
      dirty={mode !== start.mode || max !== start.max}
      primary={{ label: tr("kit.save"), disabled: busy, onClick: () => void save() }}
    >
      <RadioList
        label={TILL_RIGHTS[right.code] ?? right.code}
        value={mode}
        onChange={setMode}
        options={[
          { key: "allow", title: RIGHT_MODES.allow, text: limited ? tr("staff.right_allow_limit") : undefined },
          { key: "ask", title: RIGHT_MODES.ask, text: tr("staff.right_ask_text"), disabled: owner },
          { key: "deny", title: RIGHT_MODES.deny, text: tr("staff.right_deny_text"), disabled: owner },
        ]}
      />
      {withMax && (
        <PanelRow label={discount ? tr("staff.discount_limit") : tr("staff.return_limit")} wide required={discount} error={bad ?? undefined} check={maxError} hint={discount ? undefined : tr("staff.return_limit_hint")}>
          {(id) => (
            <NumberField
              id={id}
              value={max}
              rules={rules}
              showError={false}
              placeholder={discount ? undefined : tr("staff.no_limit")}
              onChange={(v) => {
                setMax(v);
                setBad(null);
              }}
            />
          )}
        </PanelRow>
      )}
    </FormPanel>
  );
}
