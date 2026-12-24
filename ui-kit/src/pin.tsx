import { useState, useSyncExternalStore, type ReactNode, type Ref } from "react";
import { Icon } from "./icons";
import { tr } from "./i18n";

export const PIN_LENGTH = 4;

/** Добавить цифру к PIN (не длиннее 4). */
export function pinPush(pin: string, digit: string): string {
  return pin.length >= PIN_LENGTH || !/^\d$/.test(digit) ? pin : pin + digit;
}

/** Открыты ли цифры в окнах (не на входе): выбор стрелкой помнит этот компьютер — сенсорный экран (ADR-0059). */
let padInDialogs = false;
let savePad: (on: boolean) => void = () => undefined;
const padListeners = new Set<() => void>();
/** При запуске программы: сохранённый выбор и куда его записывать. */
export function initPinPad(on: boolean, save: (on: boolean) => void) {
  padInDialogs = on;
  savePad = save;
}
function openPadInDialogs(on: boolean) {
  padInDialogs = on;
  savePad(on);
  padListeners.forEach((f) => f());
}
function usePadInDialogs(): boolean {
  return useSyncExternalStore(
    (f) => {
      padListeners.add(f);
      return () => padListeners.delete(f);
    },
    () => padInDialogs,
  );
}

/**
 * Цифры под кружками — один вид на входе и в окнах: 1–9, 0 и «⌫». Нажатие не забирает курсор из поля PIN-кода:
 * можно продолжать с клавиатуры.
 */
function PinPad({ place, value, onChange, disabled }: { place: "entry" | "dialog"; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <div className="uk-pinpad" data-place={place}>
      {["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"].map((d) =>
        d === "" ? (
          <span key="gap" />
        ) : (
          <button
            key={d}
            type="button"
            className="uk-pinpad__key"
            aria-label={d === "⌫" ? tr("kit.erase_digit") : undefined}
            disabled={disabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onChange(d === "⌫" ? value.slice(0, -1) : pinPush(value, d))}
          >
            {d}
          </button>
        ),
      )}
    </div>
  );
}

/**
 * PIN-код — один вид на всё приложение (ADR-0036 п. 2, ADR-0059; замечания 23, 159, 352, 447): четыре кружка в рамке,
 * набор с клавиатуры, Enter — `onSubmit` или кнопка формы. Стрелка справа открывает и закрывает цифры под кружками:
 * на входе (`place="entry"`) они открыты, в остальных местах (`place="dialog"`) закрыты, пока на этом компьютере их не
 * откроют. Других полей для PIN-кода нет.
 *
 * Не поле пароля: система и браузер не подставляют сохранённое. Скан бейджа при курсоре в поле забирает `useScanner`
 * (`data-scan="badge"`).
 */
export function PinEntry({
  place,
  value,
  onChange,
  onSubmit,
  onFocus,
  disabled,
  label = tr("kit.pin"),
  id,
  autoFocus,
  inputRef,
  onReject,
  active = true,
}: {
  place: "entry" | "dialog";
  value: string;
  onChange: (v: string) => void;
  /** Enter в поле; без него Enter отправляет форму вокруг. */
  onSubmit?: () => void;
  onFocus?: () => void;
  disabled?: boolean;
  label?: string;
  id?: string;
  autoFocus?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  /** Набраны не цифры — поле их не берёт, окно говорит почему (замечание 104 к b1.6). */
  onReject?: () => void;
  /** Полей несколько (смена PIN-кода) — цифры только у того, где курсор. */
  active?: boolean;
}) {
  const [entryPad, setEntryPad] = useState(true);
  const dialogPad = usePadInDialogs();
  const open = active && (place === "entry" ? entryPad : dialogPad);
  return (
    <>
      <span className="uk-pin-input" data-disabled={disabled ? "true" : undefined}>
        <input
          ref={inputRef}
          id={id}
          className="uk-pin-input__field"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          data-1p-ignore="true"
          data-lpignore="true"
          data-scan="badge"
          aria-label={id ? undefined : label}
          maxLength={PIN_LENGTH}
          autoFocus={autoFocus}
          disabled={disabled}
          value={value}
          onFocus={onFocus}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || !onSubmit) return;
            e.preventDefault();
            onSubmit();
          }}
          onChange={(e) => {
            const raw = e.target.value;
            if (/\D/.test(raw)) onReject?.();
            const v = raw.replace(/\D/g, "").slice(0, PIN_LENGTH);
            if (v !== value || !/\D/.test(raw)) onChange(v);
          }}
        />
        <span className="uk-pin-dots" aria-hidden="true">
          {Array.from({ length: PIN_LENGTH }, (_, i) => (
            <span key={i} className="uk-pin-dot" data-on={i < value.length ? "true" : "false"} />
          ))}
        </span>
        <button
          type="button"
          className="uk-pin-input__toggle"
          aria-label={open ? tr("kit.hide_digits") : tr("kit.show_digits")}
          data-tip={open ? tr("kit.hide_digits") : tr("kit.show_digits")}
          aria-expanded={open}
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            // Курсор — в поле этой стрелки: дальше можно и с клавиатуры.
            e.currentTarget.parentElement?.querySelector("input")?.focus();
            (place === "entry" ? setEntryPad : openPadInDialogs)(!open);
          }}
        >
          <Icon name="chevronDown" size={18} strokeWidth={2} />
        </button>
      </span>
      {open && <PinPad place={place} value={value} onChange={onChange} disabled={disabled} />}
    </>
  );
}

/** Серый блок «Отсканируйте свой бейдж или введите PIN-код» с кружками — в окнах подтверждения и в кассе. */
export function PinBox({ children }: { children: ReactNode }) {
  return (
    <div className="uk-cf__pinbox">
      <span className="uk-cf__hint">{tr("kit.scan_badge_or_pin")}</span>
      {children}
    </div>
  );
}
