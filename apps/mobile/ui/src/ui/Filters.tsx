import { Fragment, useEffect, useRef, useState } from "react";
import { FilterField, GroupList, Icon, groupsText, Pill, RangeCalendar, periodDates, periodTerms, periodText, type PhoneKit } from "@retail/ui-kit";
import { tr } from "../i18n";
import { IconBtn, Page } from "./parts";

/** Столько вариантов с таким текстом помещается плитками в две строки; больше — отдельной страницей выбора. */
const TILES = 4;
const TILES_TEXT = 44;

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

export const FilterChoice: PhoneKit["Choice"] = ({ label, value, options, many, empty = tr("kit.all"), onChange }) => {
  const [open, setOpen] = useState(false);
  const chosen = many ? listOf(value) : value ? [value] : [];
  if (options.length <= TILES && options.map(([, t]) => t).join("").length < TILES_TEXT) {
    const tile = (v: string, text: string, on: boolean) => (
      <Pill key={v} selected={on} onClick={() => onChange(many ? toggled(value, v, options) : v)}>
        {text}
      </Pill>
    );
    return (
      <FilterField label={label}>
        {() => (
          <div className="m-chipset" role="group" aria-label={label}>
            {tile("", empty, chosen.length === 0)}
            {options.map(([v, t]) => tile(v, t, chosen.includes(v)))}
          </div>
        )}
      </FilterField>
    );
  }
  const names = chosen.map((v) => options.find(([k]) => k === v)?.[1]).filter(Boolean);
  const text = !chosen.length ? empty : names.length > 2 || !names.length ? tr("kit.chosen_count", { count: chosen.length }) : names.join(", ");
  return (
    <>
      <Row label={label} value={text} on={chosen.length > 0} onClick={() => setOpen(true)} />
      {open && (
        <ChoicePage
          label={label}
          empty={empty}
          value={value}
          options={options}
          many={many}
          onDone={(v) => {
            onChange(v);
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
};

/** Варианты на весь экран: одно значение выбирается нажатием, несколько — отмечаются и подтверждаются галочкой. */
function ChoicePage({ label, empty, value, options, many, onDone, onClose }: { label: string; empty: string; value: string; options: readonly Option[]; many?: boolean; onDone: (v: string) => void; onClose: () => void }) {
  const [draft, setDraft] = useState(value);
  const chosen = many ? listOf(draft) : [draft];
  const count = many ? chosen.length : 0;
  const groups: { title: string; options: Option[] }[] = [{ title: "", options: [["", empty]] }];
  for (const o of options) {
    const last = groups[groups.length - 1];
    if (last && last.title === (o[2] ?? "")) last.options.push(o);
    else groups.push({ title: o[2] ?? "", options: [o] });
  }
  return (
    <Page title={label} sub={many ? (count ? tr("kit.chosen_count", { count }) : tr("m.can_pick_many")) : undefined} onBack={onClose} tools={many && <Apply label={tr("common.done")} onReset={count ? () => setDraft("") : undefined} onDone={() => onDone(draft)} />}>
      <div role={many ? "group" : "radiogroup"} aria-label={label}>
        {groups.map((g) => (
          <Fragment key={g.title}>
            {g.title && <h2 className="m-group">{g.title}</h2>}
            <div className="m-block m-pick">
              {g.options.map(([v, text]) => {
                const on = v ? chosen.includes(v) : !draft;
                return (
                  <button key={v} type="button" role={many ? "checkbox" : "radio"} aria-checked={on} className="m-line" onClick={() => (many ? setDraft(toggled(draft, v, options)) : onDone(v))}>
                    <span className="m-line__t">
                      <b>{text}</b>
                    </span>
                    {on && <Icon name="check" size={22} strokeWidth={2.4} />}
                  </button>
                );
              })}
            </div>
          </Fragment>
        ))}
      </div>
    </Page>
  );
}

/** Варианты группами: список раскрывается под полем и прокручивается сам. */
export const FilterGroups: PhoneKit["Groups"] = ({ label, groups, value, onChange }) => {
  const [open, setOpen] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) list.current?.scrollIntoView({ block: "nearest" });
  }, [open]);
  return (
    <div className="m-drop">
      <Row label={label} value={groupsText(groups, value) || tr("kit.all")} on={value !== ""} open={open} onClick={() => setOpen(!open)} />
      {open && (
        <div ref={list} className="m-drop__l">
          <GroupList label={label} groups={groups} value={value} onChange={onChange} onAll={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
};

export const FilterPeriod: PhoneKit["Period"] = ({ label, value, today, future, onChange }) => {
  const [open, setOpen] = useState<"terms" | "days" | null>(null);
  const [draft, setDraft] = useState(value);
  const [all, ...terms] = periodTerms();
  const own = draft.includes("..");
  const { from, to } = periodDates(own ? draft : "", today);
  const close = () => setOpen(null);
  return (
    <div className="m-period">
      <Row label={label} value={periodText(value)} on={value !== ""} onClick={() => setOpen("terms")} />
      <IconBtn
        icon="calendar"
        label={tr("kit.pick_dates")}
        accent={value.includes("..")}
        onClick={() => {
          setDraft(value);
          setOpen("days");
        }}
      />
      {open === "terms" && (
        <ChoicePage
          label={label}
          empty={all[1]}
          value={value}
          options={terms}
          onDone={(v) => {
            onChange(v);
            close();
          }}
          onClose={close}
        />
      )}
      {open === "days" && (
        <Page
          title={label}
          sub={from && to ? periodText(draft) : undefined}
          onBack={close}
          tools={
            <Apply
              label={tr("common.done")}
              onReset={own ? () => setDraft("") : undefined}
              onDone={() => {
                onChange(own ? draft : value.includes("..") ? "" : value);
                close();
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
