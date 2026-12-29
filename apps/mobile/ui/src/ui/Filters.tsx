import { Fragment, useEffect, useRef, useState } from "react";
import { fold, GroupList, Icon, groupsText, RangeCalendar, periodDates, periodTerms, periodText, type PhoneKit } from "@retail/ui-kit";
import { tr } from "../i18n";
import { IconBtn, Page } from "./parts";

/** Длинному списку нужен поиск — как у `PickList` на компьютере. */
const SEARCH_FROM = 8;

/** «Сбросить» и зелёная галочка в шапке страницы: видны всегда, и при открытой клавиатуре (ADR-0102). */
function Apply({ label, onReset, onDone, disabled }: { label: string; onReset?: () => void; onDone: () => void; disabled?: boolean }) {
  return (
    <>
      <button type="button" className="m-reset" disabled={!onReset} onClick={onReset}>
        {tr("kit.reset")}
      </button>
      <IconBtn icon="check" label={label} accent disabled={disabled} onClick={onDone} />
    </>
  );
}

export const FiltersPage: PhoneKit["Filters"] = ({ found, onReset, onShow, invalid, showLabel, onClose, children }) => (
  <Page title={tr("kit.filters")} sub={found ? tr("kit.found_count", { found }) : undefined} onBack={onClose} tools={<Apply label={showLabel} onReset={onReset} disabled={invalid} onDone={onShow} />}>
    <div className="m-filters">{children}</div>
  </Page>
);

function Row({ label, value, on, open, onClick }: { label: string; value: string; on: boolean; open?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="m-select" data-on={on || undefined} aria-expanded={open} onClick={onClick}>
      <small>{label}</small>
      <b>{value}</b>
      <Icon name="chevronDown" size={20} />
    </button>
  );
}

type Option = readonly [string, string, string?];
const listOf = (v: string) => v.split(";").filter(Boolean);

/** Отметить или снять значение; отмечены все — то же, что ни одного. */
function toggled(value: string, v: string, options: readonly Option[]): string {
  if (!v) return "";
  const now = listOf(value);
  const next = now.includes(v) ? now.filter((x) => x !== v) : options.map(([k]) => k).filter((k) => k === v || now.includes(k));
  return next.length === options.length ? "" : next.join(";");
}

/** Список под полем: нажатие мимо закрывает, раскрыт всегда один (ADR-0136). */
function useDrop() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    box.current?.querySelector(".m-drop__l")?.scrollIntoView({ block: "nearest" });
    const away = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("click", away, true);
    return () => document.removeEventListener("click", away, true);
  }, [open]);
  return { open, setOpen, box };
}

/** Варианты поля. Одно значение закрывает список, несколько — отмечаются, «Все» снимает отметки и закрывает. */
function Options({ label, empty, value, options, many, onChange, onClose }: { label: string; empty: string; value: string; options: readonly Option[]; many?: boolean; onChange: (v: string) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const chosen = many ? listOf(value) : [value];
  const find = fold(q.trim());
  const groups: { title: string; options: Option[] }[] = find ? [] : [{ title: "", options: [["", empty]] }];
  for (const o of options) {
    if (find && !fold(o[1]).includes(find)) continue;
    const last = groups[groups.length - 1];
    if (last && last.title === (o[2] ?? "")) last.options.push(o);
    else groups.push({ title: o[2] ?? "", options: [o] });
  }
  return (
    <div className="m-drop__l">
      {options.length > SEARCH_FROM && <input className="m-drop__q" type="search" autoComplete="off" spellCheck={false} placeholder={tr("kit.search")} aria-label={tr("kit.search_in", { label })} value={q} onChange={(e) => setQ(e.target.value)} />}
      <div className="uk-groups" role={many ? "group" : "radiogroup"} aria-label={label}>
        {groups.map((g) => (
          <Fragment key={g.title}>
            {g.title && <h3>{g.title}</h3>}
            {g.options.map(([v, text]) => {
              const on = v ? chosen.includes(v) : !value;
              return (
                <button
                  key={v}
                  type="button"
                  role={many ? "checkbox" : "radio"}
                  aria-checked={on}
                  onClick={() => {
                    onChange(many ? toggled(value, v, options) : v);
                    if (!many || !v) onClose();
                  }}
                >
                  <span>{text}</span>
                  {on && <Icon name="check" size={20} strokeWidth={2.4} />}
                </button>
              );
            })}
          </Fragment>
        ))}
        {!groups.length && <p>{tr("kit.nothing_found")}</p>}
      </div>
    </div>
  );
}

export const FilterChoice: PhoneKit["Choice"] = ({ label, value, options, many, empty = tr("kit.all"), onChange }) => {
  const { open, setOpen, box } = useDrop();
  const chosen = many ? listOf(value) : value ? [value] : [];
  const names = chosen.map((v) => options.find(([k]) => k === v)?.[1]).filter(Boolean);
  const text = !chosen.length ? empty : names.length > 2 || !names.length ? tr("kit.chosen_count", { count: chosen.length }) : names.join(", ");
  return (
    <div className="m-drop" ref={box}>
      <Row label={label} value={text} on={chosen.length > 0} open={open} onClick={() => setOpen(!open)} />
      {open && <Options label={label} empty={empty} value={value} options={options} many={many} onChange={onChange} onClose={() => setOpen(false)} />}
    </div>
  );
};

/** Варианты группами (ADR-0135). */
export const FilterGroups: PhoneKit["Groups"] = ({ label, groups, value, onChange }) => {
  const { open, setOpen, box } = useDrop();
  return (
    <div className="m-drop" ref={box}>
      <Row label={label} value={groupsText(groups, value) || tr("kit.all")} on={value !== ""} open={open} onClick={() => setOpen(!open)} />
      {open && (
        <div className="m-drop__l">
          <GroupList label={label} groups={groups} value={value} onChange={onChange} onAll={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
};

export const FilterPeriod: PhoneKit["Period"] = ({ label, value, today, future, terms: ownTerms, onChange }) => {
  const [days, setDays] = useState(false);
  const { open: terms, setOpen: setTerms, box } = useDrop();
  const [draft, setDraft] = useState(value);
  const [all, ...options] = ownTerms ?? periodTerms();
  const text = (ownTerms ?? []).find(([v]) => v === value)?.[1] ?? periodText(value);
  const own = draft.includes("..");
  const { from, to } = periodDates(own ? draft : "", today);
  return (
    <div className="m-drop" ref={box}>
      <div className="m-period">
        <Row label={label} value={text} on={value !== ""} open={terms} onClick={() => setTerms(!terms)} />
        <IconBtn
          icon="calendar"
          label={tr("kit.pick_dates")}
          accent={value.includes("..")}
          onClick={() => {
            setTerms(false);
            setDraft(value);
            setDays(true);
          }}
        />
      </div>
      {terms && <Options label={label} empty={all[1]} value={value} options={options} onChange={onChange} onClose={() => setTerms(false)} />}
      {days && (
        <Page
          title={label}
          sub={from && to ? periodText(draft) : undefined}
          onBack={() => setDays(false)}
          tools={
            <Apply
              label={tr("common.done")}
              onReset={own ? () => setDraft("") : undefined}
              onDone={() => {
                onChange(own ? draft : value.includes("..") ? "" : value);
                setDays(false);
              }}
            />
          }
        >
          <div className="uk-cal m-cal">
            <RangeCalendar value={draft} today={today} future={future} onChange={setDraft} />
          </div>
        </Page>
      )}
    </div>
  );
};
