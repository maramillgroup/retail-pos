import { PickList } from "./picklist";
import { tr } from "./i18n";

export interface Employee {
  id: string;
  name: string;
  role: string;
}

/** Сотрудник строкой: круг с буквой, имя, под ним роль. */
export function EmployeeLine({ name, role }: { name: string; role?: string }) {
  return (
    <span className="uk-emp">
      <span className="uk-emp__mark" data-letter={(name.trim()[0] ?? tr("kit.app_letter")).toUpperCase()} aria-hidden="true" />
      <span className="uk-emp__text">
        <b>{name}</b>
        {role && (
          <>
            <span className="uk-visually-hidden"> — </span>
            <small>{role}</small>
          </>
        )}
      </span>
    </span>
  );
}

/** Выбор сотрудника на экране входа — выпадающим списком (ADR-0118). */
export function EmployeePick({ people, value, onChange, disabled }: { people: Employee[]; value: string | null; onChange: (id: string) => void; disabled?: boolean }) {
  return (
    <span className="uk-emp-pick">
      <PickList
        label={tr("kit.employee")}
        value={value ?? ""}
        placeholder={tr("kit.pick_employee")}
        disabled={disabled}
        options={people.map((p): [string, string] => [p.id, `${p.name} — ${p.role}`])}
        show={(id) => {
          const p = people.find((x) => x.id === id);
          return p && <EmployeeLine name={p.name} role={p.role} />;
        }}
        onChange={onChange}
      />
    </span>
  );
}
