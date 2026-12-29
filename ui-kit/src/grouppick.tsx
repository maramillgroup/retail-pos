import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons";
import { tr } from "./i18n";
import { useListPlace } from "./place";

/** Варианты одной группы: «Документы» — «Создание», «Изменение»… */
export interface OptionGroup {
  key: string;
  title: string;
  options: readonly (readonly [string, string])[];
}

const listOf = (v: string) => v.split(";").filter(Boolean);
const keysOf = (g: OptionGroup) => g.options.map(([k]) => k);

/** Выбранное словами: группа целиком — её названием, больше двух названий — «Выбрано: 5». */
export function groupsText(groups: readonly OptionGroup[], value: string): string {
  const on = listOf(value);
  const names = groups.flatMap((g) => (keysOf(g).every((k) => on.includes(k)) ? [g.title] : g.options.filter(([k]) => on.includes(k)).map(([, name]) => name)));
  const shown = [...new Set(names)];
  return shown.length > 2 ? tr("kit.chosen_count", { count: on.length }) : shown.join(", ");
}

/**
 * Варианты группами (ADR-0135): нажатие на группу отмечает её целиком, стрелка раскрывает операции. Раскрыта сразу только
 * группа, в которой отмечена часть. Несколько значений — через «;», отмечено всё — то же, что ничего.
 */
export function GroupList({ label, groups, value, onChange, onAll }: { label: string; groups: readonly OptionGroup[]; value: string; onChange: (v: string) => void; onAll?: () => void }) {
  const on = listOf(value);
  const all = [...new Set(groups.flatMap(keysOf))];
  const [shown, setShown] = useState<string[]>(() => groups.filter((g) => keysOf(g).some((k) => on.includes(k)) && !keysOf(g).every((k) => on.includes(k))).map((g) => g.key));
  const put = (keys: string[], add: boolean) => {
    const next = all.filter((k) => (keys.includes(k) ? add : on.includes(k)));
    onChange(next.length === all.length ? "" : next.join(";"));
  };
  const check = <Icon name="check" size={20} strokeWidth={2.4} />;
  return (
    <div className="uk-groups" role="group" aria-label={label}>
      <button
        type="button"
        role="checkbox"
        aria-checked={on.length === 0}
        onClick={() => {
          onChange("");
          onAll?.();
        }}
      >
        <span>{tr("kit.all")}</span>
        {on.length === 0 && check}
      </button>
      {groups.map((g) => {
        const keys = keysOf(g);
        const n = keys.filter((k) => on.includes(k)).length;
        const full = n === keys.length;
        const see = shown.includes(g.key);
        return (
          <div key={g.key}>
            <div className="uk-groups__head">
              <button type="button" role="checkbox" aria-checked={full ? true : n ? "mixed" : false} onClick={() => put(keys, !full)}>
                <span>
                  {g.title}
                  {n > 0 && !full && <small>{tr("kit.chosen_of", { n, all: keys.length })}</small>}
                </span>
                {full && check}
              </button>
              <button type="button" className="uk-groups__more" aria-expanded={see} aria-label={tr("kit.show_group", { group: g.title })} onClick={() => setShown(see ? shown.filter((x) => x !== g.key) : [...shown, g.key])}>
                <Icon name="chevronDown" size={20} />
              </button>
            </div>
            {see && (
              <div className="uk-groups__in">
                {g.options.map(([k, name]) => (
                  <button key={k} type="button" role="checkbox" aria-checked={on.includes(k)} onClick={() => put([k], !on.includes(k))}>
                    <span>{name}</span>
                    {on.includes(k) && check}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Поле с вариантами группами: вид и место списка — как у `PickList`. */
export function GroupPick({ id, label, groups, value, onChange }: { id?: string; label: string; groups: readonly OptionGroup[]; value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const { place, put } = useListPlace(btn, box, open, 400);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    // Esc закрывает только список — не панель фильтров под ним.
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      btn.current?.focus();
    };
    document.addEventListener("mousedown", away);
    window.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("mousedown", away);
      window.removeEventListener("keydown", esc, true);
    };
  }, [open]);
  return (
    <span className="uk-pick" ref={box}>
      <button
        ref={btn}
        id={id}
        type="button"
        className="uk-pick__btn"
        aria-label={label}
        aria-expanded={open}
        onClick={() => {
          if (!open) put();
          setOpen(!open);
        }}
      >
        {groupsText(groups, value) || tr("kit.all")}
      </button>
      {open && (
        // Щелчок в списке не доходит до <label> вокруг поля — как у `PickList`.
        <span className={place?.up ? "uk-pick__pop uk-pick__pop--groups uk-pick__pop--up" : "uk-pick__pop uk-pick__pop--groups"} style={place?.style} onClick={(e) => e.preventDefault()}>
          <GroupList label={label} groups={groups} value={value} onChange={onChange} onAll={() => setOpen(false)} />
        </span>
      )}
    </span>
  );
}
