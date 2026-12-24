import { useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from "react";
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

/** Кнопка «клавиатура со стрелкой»: открывает и закрывает цифры на экране (замечание 449). Курсор остаётся в поле. */
function PadToggle({ open, disabled, onToggle }: { open: boolean; disabled?: boolean; onToggle: () => void }) {
  const label = open ? tr("kit.hide_digits") : tr("kit.show_digits");
  return (
    <button type="button" className="uk-pin-toggle" aria-label={label} data-tip={label} aria-expanded={open} disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={onToggle}>
      <Icon name="keyboard" size={24} strokeWidth={1.8} />
      <Icon name="chevronDown" size={14} strokeWidth={2.4} />
    </button>
  );
}

/**
 * Одни цифры на несколько полей (смена PIN-кода, замечание 469): кнопка и клавиатура стоят под всеми полями и пишут в
 * то, где курсор. Поля при этом — `PinEntry` с `keys={false}`. `children` — подсказка слева от кнопки.
 */
export function PinKeys({ value, onChange, disabled, children }: { value: string; onChange: (v: string) => void; disabled?: boolean; children?: ReactNode }) {
  const open = usePadInDialogs();
  return (
    <div className="uk-pin-keys">
      <div className="uk-pin-keys__row">
        {children}
        <PadToggle open={open} disabled={disabled} onToggle={() => openPadInDialogs(!open)} />
      </div>
      {open && <PinPad place="dialog" value={value} onChange={onChange} disabled={disabled} />}
    </div>
  );
}

/**
 * PIN-код — один вид на всё приложение (ADR-0036 п. 2, ADR-0059; замечания 23, 159, 352, 447, 449): четыре кружка в
 * рамке, набор с клавиатуры, Enter — `onSubmit` или кнопка формы. Рядом с полем — отдельная кнопка с клавиатурой: она
 * открывает и закрывает цифры под полем. На входе (`place="entry"`) они открыты, в остальных местах (`place="dialog"`)
 * закрыты, пока на этом компьютере их не откроют. Других полей для PIN-кода нет.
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
  keys = true,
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
  /** Полей несколько — цифры у них общие (`PinKeys`), своей кнопки у поля нет. */
  keys?: boolean;
}) {
  const [entryPad, setEntryPad] = useState(true);
  const dialogPad = usePadInDialogs();
  const open = keys && (place === "entry" ? entryPad : dialogPad);
  const box = useRef<HTMLSpanElement>(null);
  return (
    <>
      <span className="uk-pin-row">
        <span ref={box} className="uk-pin-input" data-disabled={disabled ? "true" : undefined}>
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
        </span>
        {keys && (
          <PadToggle
            open={open}
            disabled={disabled}
            onToggle={() => {
              // Курсор — в поле этой кнопки: дальше можно и с клавиатуры.
              box.current?.querySelector("input")?.focus();
              (place === "entry" ? setEntryPad : openPadInDialogs)(!open);
            }}
          />
        )}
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
