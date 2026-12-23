import { useEffect, useId, useRef, useState } from "react";
import { StatusPill } from "./list";
import { Icon, type IconName } from "./icons";
import { tr } from "./i18n";

/** Строка результатов: ведёт по адресу (`href`) или выполняет действие (`onPick`). */
export interface SearchRow {
  key: string;
  icon: IconName;
  title: string;
  sub?: string;
  /** Справа: цена, сумма, дата. */
  side?: string;
  pill?: { kind: "ok" | "warn" | "mute" | "info"; text: string };
  href?: string;
  /** Для ссылки — вместе с переходом, иначе — вместо него. */
  onPick?: () => void;
}

export interface SearchSection {
  key: string;
  title: string;
  rows: SearchRow[];
  /** «Показать все ›» — списки с этим запросом. */
  more?: { key: string; label: string; href: string; onPick?: () => void }[];
}

/**
 * Общий поиск верхней полосы (макет TopBar, ТЗ §9.10): поле с подсказкой «Ctrl K», на узком окне — лупа, открывающая
 * поле во всю полосу. Под полем — группы результатов; ↑↓ и Enter, щелчок, Esc и щелчок мимо закрывают. Строки —
 * ссылки, поэтому «Изменения не сохранены» спрашивается, как при любом переходе (`LeaveGuardHost`).
 */
export function TopBarSearch({
  value,
  onChange,
  open,
  onOpen,
  onClose,
  sections,
  note,
  ready,
  pickFirst,
}: {
  value: string;
  onChange: (v: string) => void;
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  sections: SearchSection[];
  /** Вместо результатов или под ними: «Ищем…», «Ничего не найдено», ошибка. */
  note?: string | null;
  /** Результаты — на набранный запрос; пока нет, Enter ждёт их (сканер набирает код и сразу жмёт Enter). */
  ready: boolean;
  /** Открыть первую строку сразу: отсканирован штрихкод. */
  pickFirst?: boolean;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(-1);
  const entered = useRef(false);
  const close = useRef(onClose);
  close.current = onClose;
  const query = value.trim();

  const items = () => [...(panel.current?.querySelectorAll<HTMLElement>("[data-pick]") ?? [])];
  // Щелчок, а не свой переход: так срабатывает и вопрос о несохранённых изменениях.
  const pick = (i: number) => items()[i]?.click();

  // Первая строка найденного выбрана сразу — Enter открывает её; в пустом поле выбирать нечего.
  useEffect(() => {
    setActive(query && ready ? 0 : -1);
  }, [query, ready, sections]);
  useEffect(() => {
    if (open) panel.current?.querySelector(`[data-pick="${active}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [active, open]);

  useEffect(() => {
    if (!open) {
      entered.current = false;
      input.current?.blur();
      return;
    }
    // Узкое окно: поле появилось только что. Обычное: открыто клавишами — курсор в поле, прежний текст выделен.
    if (document.activeElement !== input.current) {
      input.current?.focus();
      input.current?.select();
    }
    const onDown = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) close.current();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  useEffect(() => {
    if (!open || !ready || !(pickFirst || entered.current)) return;
    entered.current = false;
    pick(0);
    // Один раз на каждый ответ.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, ready, pickFirst, sections]);

  let n = -1;
  const option = () => {
    n += 1;
    return { id: `${id}-${n}`, role: "option", "aria-selected": n === active, "data-pick": n, tabIndex: -1 } as const;
  };
  return (
    <div
      className="uk-tsearch"
      ref={box}
      data-open={open ? "true" : undefined}
      onBlur={(e) => {
        // Tab увёл из поиска; щелчок мимо ловит `mousedown`, а окно без фокуса поиск не закрывает.
        if (e.relatedTarget && !box.current?.contains(e.relatedTarget)) onClose();
      }}
    >
      <button type="button" className="uk-topbar__ic uk-tsearch__btn" aria-label={tr("kit.open_search")} data-tip={tr("kit.open_search")} aria-expanded={open} onClick={onOpen}>
        <Icon name="search" size={18} strokeWidth={2} />
      </button>
      <label className="uk-tsearch__field">
        <Icon name="search" size={16} strokeWidth={2} />
        <input
          ref={input}
          type="search"
          role="combobox"
          aria-label={tr("kit.search_all")}
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={open && active >= 0 ? `${id}-${active}` : undefined}
          autoComplete="off"
          spellCheck={false}
          maxLength={100}
          placeholder={tr("kit.search_all_hint")}
          value={value}
          onFocus={onOpen}
          onClick={onOpen}
          onChange={(e) => {
            entered.current = false;
            onChange(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              // Esc закрывает поиск, а не панель или окно под ним; набранное остаётся: стирание поля самим браузером
              // открыло бы список снова.
              e.preventDefault();
              e.stopPropagation();
              e.nativeEvent.stopImmediatePropagation();
              onClose();
            } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const last = items().length - 1;
              setActive((a) => Math.max(0, Math.min(last, a + (e.key === "ArrowDown" ? 1 : -1))));
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (!query && active < 0) return;
              if (query && !ready) entered.current = true;
              else pick(Math.max(0, active));
            }
          }}
        />
        {/* На Mac — ⌘K, на Windows — Ctrl K (замечание 30 к b1.2). */}
        {!value && <kbd className="uk-tsearch__kbd">{/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K"}</kbd>}
      </label>
      {open && (
        // Нажатие в списке не уводит курсор из поля: иначе список закрылся бы раньше выбора.
        <div ref={panel} className="uk-tsearch__panel" onMouseDown={(e) => e.preventDefault()}>
          <div id={`${id}-list`} role="listbox" aria-label={tr("kit.search_results")}>
            {sections.map((s) => (
              <div key={s.key} role="group" aria-label={s.title} className="uk-tsearch__group">
                <div className="uk-tsearch__head" aria-hidden="true">
                  {s.title}
                </div>
                {s.rows.map((r) => {
                  const body = (
                    <>
                      <span className="uk-tsearch__ico" aria-hidden="true">
                        <Icon name={r.icon} size={16} strokeWidth={2} />
                      </span>
                      <span className="uk-tsearch__text">
                        <b>{r.title}</b>
                        {r.sub && <small>{r.sub}</small>}
                      </span>
                      {r.pill && <StatusPill kind={r.pill.kind}>{r.pill.text}</StatusPill>}
                      {r.side && <span className="uk-tsearch__side">{r.side}</span>}
                    </>
                  );
                  return r.href ? (
                    <a key={r.key} {...option()} className="uk-tsearch__row" href={r.href} onClick={r.onPick}>
                      {body}
                    </a>
                  ) : (
                    <button key={r.key} type="button" {...option()} className="uk-tsearch__row" onClick={r.onPick}>
                      {body}
                    </button>
                  );
                })}
                {s.more?.map((m) => (
                  <a key={m.key} {...option()} className="uk-tsearch__more" href={m.href} onClick={m.onPick ?? onClose}>
                    {m.label}
                  </a>
                ))}
              </div>
            ))}
          </div>
          {note && (
            <div className="uk-tsearch__note" role="status">
              {note}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
