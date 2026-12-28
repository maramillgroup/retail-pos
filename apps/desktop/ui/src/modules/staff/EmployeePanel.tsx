import { useState } from "react";
import {
  Checkbox,
  CountedInput,
  DateField,
  FormPanel,
  MoreFields,
  NumberField,
  PHONE_PLACEHOLDER,
  PanelRow,
  SelectBox,
  dateError,
  dmy,
  formatPhone,
  numberError,
  parseDmy,
  parseNumber,
  phoneError,
  phoneText,
  scrollToFirstError,
  todayIso,
  useNumbers,
} from "@retail/ui-kit";
import { api, type EmployeeInput, type EmployeeView, type Me, type NewEmployee, type StaffRole } from "../../api/client";
import { discountField, discountRules, fullName, iinError } from "./model";
import { tr } from "../../i18n";

/** Дата рождения — раньше 2000 года. */
const BIRTH_FROM = 1920;

interface Form {
  first: string;
  last: string;
  position: string;
  role: string;
  phone: string;
  whatsapp: string;
  hired: string;
  birth: string;
  iin: string;
  note: string;
  /** Ручная скидка разрешена; `max` — наибольшая, %. */
  discount: boolean;
  max: string;
}

const formOf = (v: EmployeeView | null): Form => ({
  first: v?.employee.first_name ?? "",
  last: v?.employee.last_name ?? "",
  position: v?.employee.position ?? "",
  role: v?.employee.role_id ?? "",
  phone: v ? formatPhone(v.employee.phone) : "",
  whatsapp: v ? formatPhone(v.employee.whatsapp) : "",
  hired: v?.employee.hired_at ? dmy(v.employee.hired_at) : "",
  birth: v?.employee.birth_date ? dmy(v.employee.birth_date) : "",
  iin: v?.personal_tax_id ?? "",
  note: v?.employee.note ?? "",
  discount: (v?.employee.discount_max_bp ?? null) !== null,
  max: discountField(v?.employee.discount_max_bp ?? null),
});

/**
 * «Новый сотрудник» и «Изменить сотрудника» (макеты People, EmployeeView): временный PIN-код создаёт программа, поэтому
 * поля для него нет. Дата рождения и ИИН — только с правом на личные данные.
 */
export function EmployeePanel({
  session,
  me,
  view,
  roles,
  onCreated,
  onSaved,
  onClose,
}: {
  session: string;
  me: Me;
  /** `null` — новый сотрудник. */
  view: EmployeeView | null;
  roles: StaffRole[];
  onCreated?: (made: NewEmployee, printBadge: boolean, name: string, position: string) => void;
  onSaved?: () => void;
  onClose: () => void;
}) {
  const [initial] = useState<Form>(() => formOf(view));
  const [f, setF] = useState<Form>(initial);
  // Скидку уже меняли — выбор роли её не перезаписывает.
  const [ownDiscount, setOwnDiscount] = useState(view !== null);
  const [badge, setBadge] = useState(true);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const today = todayIso();
  const rules = discountRules(useNumbers());
  const personal = me.permissions.includes("staff.personal.view");
  const canPrint = me.permissions.includes("staff.badges");
  const self = view?.employee.user_id === me.user_id;
  // Владелец в магазине один — кто его зарегистрировал (ADR-0115): роль «Владелец» видна только тому, у кого она есть.
  const choices = roles.filter((r) => r.code !== "owner" || r.id === initial.role || (me.is_owner && view?.employee.registered));
  const fixed = Boolean(view?.employee.registered) && view?.employee.role_code === "owner";
  const set = (p: Partial<Form>) => {
    setF((x) => ({ ...x, ...p }));
    setErrs((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !(k in p))));
  };
  // Новому сотруднику скидка ставится по роли (вопрос 116), дальше она — только в карточке.
  const setRole = (id: string) => {
    const bp = roles.find((r) => r.id === id)?.discount_max_bp ?? null;
    set({ role: id, ...(ownDiscount ? {} : { discount: bp !== null, max: discountField(bp) }) });
  };
  const setDiscount = (p: Partial<Form>) => {
    setOwnDiscount(true);
    set(p);
  };
  const maxError = (v: string) => (v.trim() ? numberError(v, rules) : tr("staff.enter_discount"));
  // Себе скидку меняет только владелец.
  const discountLocked = self && !me.is_owner;
  const birthError = (v: string) => dateError(v, BIRTH_FROM) ?? ((parseDmy(v, BIRTH_FROM) ?? "") > today ? tr("staff.birth_future") : null);

  const save = async () => {
    setError(null);
    const e: Record<string, string> = {};
    const check = (key: keyof Form, bad: string | null) => {
      if (bad) e[key] = bad;
    };
    check("first", f.first.trim() ? null : tr("staff.enter_first_name"));
    check("role", f.role ? null : tr("staff.choose_role"));
    check("phone", phoneError(f.phone));
    check("whatsapp", phoneError(f.whatsapp));
    check("hired", dateError(f.hired));
    if (f.discount) check("max", maxError(f.max));
    if (personal) {
      check("birth", birthError(f.birth));
      check("iin", iinError(f.iin));
    }
    setErrs(e);
    if (Object.keys(e).length > 0) return scrollToFirstError();
    const text = (v: string) => v.trim() || null;
    const phone = (v: string) => (v && v !== "+" ? phoneText(v) : null);
    const body: EmployeeInput = {
      first_name: f.first.trim(),
      last_name: text(f.last),
      position: text(f.position),
      role_id: f.role,
      phone: phone(f.phone),
      whatsapp: phone(f.whatsapp),
      hired_at: parseDmy(f.hired) || null,
      note: text(f.note),
      discount_max_bp: f.discount ? Math.round((parseNumber(f.max, rules) ?? 0) * 100) : null,
      birth_date: personal ? parseDmy(f.birth, BIRTH_FROM) || null : null,
      personal_tax_id: personal ? text(f.iin.replace(/\s/g, "")) : null,
    };
    setBusy(true);
    try {
      if (view) {
        await api.updateEmployee(session, view.employee.user_id, body);
        onSaved?.();
      } else {
        const role = roles.find((r) => r.id === f.role)?.name ?? "";
        onCreated?.(await api.createEmployee(session, body), badge && canPrint, fullName(body), body.position ?? role);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : tr("common.save_failed"));
      setBusy(false);
    }
  };

  const text = (label: string, key: Exclude<keyof Form, "discount">, max: number, opts: { required?: boolean; placeholder?: string; hint?: string; mode?: "numeric" | "tel"; check?: (v: string) => string | null } = {}) => (
    <PanelRow label={label} wide required={opts.required} error={errs[key]} hint={opts.hint}>
      {(id) => (
        <CountedInput
          id={id}
          value={f[key]}
          maxLength={max}
          placeholder={opts.placeholder}
          inputMode={opts.mode}
          onChange={(v) => set({ [key]: opts.mode === "tel" ? phoneText(v) : v })}
          onBlur={() => {
            const bad = f[key] ? opts.check?.(f[key]) : null;
            if (bad) setErrs((e) => ({ ...e, [key]: bad }));
          }}
        />
      )}
    </PanelRow>
  );

  return (
    <FormPanel
      place="page"
      title={view ? tr("staff.edit_title") : tr("staff.new")}
      subtitle={view ? [initial.last, initial.first].filter(Boolean).join(" ") : undefined}
      onClose={onClose}
      dirty={JSON.stringify(f) !== JSON.stringify(initial)}
      primary={{ label: tr("kit.save"), disabled: busy, onClick: () => void save() }}
      error={error}
    >
      {text(tr("staff.first_name"), "first", 60, { required: true })}
      {text(tr("staff.last_name"), "last", 60)}
      {text(tr("staff.position"), "position", 60, { placeholder: tr("staff.position_hint") })}
      <PanelRow label={tr("common.role")} wide required error={errs.role} hint={self ? tr("staff.own_role_hint") : fixed ? tr("staff.owner_role_hint") : undefined}>
        {(id) => (
          <SelectBox id={id} value={f.role} disabled={self || fixed} onChange={(e) => setRole(e.target.value)}>
            <option value="" disabled>{tr("staff.choose_role")}</option>
            {choices.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </SelectBox>
        )}
      </PanelRow>
      {text(tr("suppliers.phone"), "phone", 20, { placeholder: PHONE_PLACEHOLDER, mode: "tel", check: phoneError })}
      <MoreFields names={["WhatsApp", ...(personal ? [tr("staff.birth_date"), tr("staff.iin")] : []), tr("staff.works_since"), tr("common.comment")].join(", ")} filled={Boolean(f.whatsapp || f.birth || f.iin || f.hired || f.note)}>
      {text("WhatsApp", "whatsapp", 20, { placeholder: PHONE_PLACEHOLDER, mode: "tel", check: phoneError, hint: tr("staff.whatsapp_hint") })}
      {personal && (
        <>
          <PanelRow label={tr("staff.birth_date")} wide error={errs.birth} check={() => birthError(f.birth)}>
            {(id) => <DateField id={id} max={today} minYear={BIRTH_FROM} value={f.birth} onChange={(v) => set({ birth: v })} />}
          </PanelRow>
          {text(tr("staff.iin"), "iin", 12, { placeholder: tr("suppliers.digits_12"), mode: "numeric", check: iinError })}
        </>
      )}
      <PanelRow label={tr("staff.works_since")} wide error={errs.hired} check={() => dateError(f.hired)}>
        {(id) => <DateField id={id} value={f.hired} onChange={(v) => set({ hired: v })} />}
      </PanelRow>
      <PanelRow label={tr("common.comment")} wide>
        {(id) => <textarea id={id} rows={3} maxLength={500} value={f.note} onChange={(e) => set({ note: e.target.value })} />}
      </PanelRow>
      </MoreFields>
      <label className="uk-set-chk">
        <Checkbox label={tr("staff.allow_discount")} checked={f.discount} disabled={discountLocked} onChange={() => setDiscount({ discount: !f.discount })} />
        {tr("staff.allow_discount")}
      </label>
      {f.discount && (
        <PanelRow label={tr("staff.discount_max")} wide required error={errs.max} check={() => maxError(f.max)} hint={discountLocked ? tr("staff.own_discount_hint") : tr("staff.discount_hint")}>
          {(id) => <NumberField id={id} value={f.max} rules={rules} showError={false} disabled={discountLocked} onChange={(v) => setDiscount({ max: v })} />}
        </PanelRow>
      )}
      {!view && canPrint && (
        <label className="uk-set-chk">
          <Checkbox label={tr("staff.print_badge_after")} checked={badge} onChange={() => setBadge(!badge)} />
          {tr("staff.print_badge_after")}
        </label>
      )}
      {!view && <p className="uk-card-flds__note">{tr("staff.pin_auto_hint")}</p>}
    </FormPanel>
  );
}
