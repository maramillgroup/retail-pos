import { useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from "react";
import { Icon } from "./icons";
import { tr } from "./i18n";

export const PIN_LENGTH = 4;

/**
 * «Проверка без PIN-кодов» (ADR-0079): окна те же, а вместо поля — пояснение. Действует только с сервером разработки:
 * сообщает сервер ПК, сам он код и не сверяет. Уходит `PIN_FREE`.
 */
export const PIN_FREE = "0000";
let pinFree = false;
const freeListeners = new Set<() => void>();
export function setPinFree(on: boolean) {
  if (on === pinFree) return;
  pinFree = on;
  freeListeners.forEach((f) => f());
}
export function usePinFree(): boolean {
  return useSyncExternalStore(
    (f) => {
      freeListeners.add(f);
      return () => freeListeners.delete(f);
    },
    () => pinFree,
  );
}

/** Добавить цифру к PIN (не длиннее 4). */
export function pinPush(pin: string, digit: string): string {
  return pin.length >= PIN_LENGTH || !/^\d$/.test(digit) ? pin : pin + digit;
}

/** Открыты ли цифры в окнах (не на входе): выбор помнит этот компьютер — сенсорный экран (ADR-0059). */
let padInDialogs = false;
let savePad: (on: boolean) => void = () => undefined;
const padListeners = new Set<() => void>();
/** Своих цифр в окнах нет — набирают клавиатурой устройства (телефон, замечание 951). */
let systemKeyboard = false;
export function pinBySystemKeyboard() {
  systemKeyboard = true;
}
/** Клавиши «Далее» у неё нет: из заполненного поля в следующее переводит четвёртая цифра (замечание 1103). */
export const pinGoesOn = () => systemKeyboard;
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
 * Цифры под кружками — круглые, один вид на входе и в окнах: 1–9, 0 и «стереть» (ADR-0077). Нажатие не забирает курсор
 * из поля PIN-кода: можно продолжать с клавиатуры.
 */
function PinPad({ place, value, onChange, disabled }: { place: "entry" | "dialog"; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <div className="uk-pinpad" data-place={place}>
      {["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "erase"].map((d) =>
        d === "" ? (
          <span key="gap" />
        ) : (
          <button
            key={d}
            type="button"
            className={d === "erase" ? "uk-pinpad__key uk-pinpad__key--erase" : "uk-pinpad__key"}
            aria-label={d === "erase" ? tr("kit.erase_digit") : undefined}
            disabled={disabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onChange(d === "erase" ? value.slice(0, -1) : pinPush(value, d))}
          >
            {d === "erase" ? <Icon name="backspace" size={26} strokeWidth={1.8} /> : d}
          </button>
        ),
      )}
    </div>
  );
}

/** «Показать цифры» / «Скрыть цифры» — текстовая кнопка под кружками или под цифрами (ADR-0077). Курсор остаётся в поле. */
function PadToggle({ open, disabled, onToggle }: { open: boolean; disabled?: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="uk-btn uk-btn--text uk-pin-toggle" aria-expanded={open} disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={onToggle}>
      {open ? tr("kit.hide_digits") : tr("kit.show_digits")}
    </button>
  );
}

/**
 * Одни цифры на несколько полей (смена PIN-кода, замечание 469): кнопка и клавиатура стоят под всеми полями и пишут в
 * то, где курсор. Поля при этом — `PinEntry` с `keys={false}`. `children` — подсказка над цифрами.
 */
export function PinKeys({ value, onChange, disabled, children }: { value: string; onChange: (v: string) => void; disabled?: boolean; children?: ReactNode }) {
  const open = usePadInDialogs();
  // У телефона своя цифровая клавиатура: второй под ней не бывает (замечание 951).
  if (systemKeyboard) return children ? <div className="uk-pin-keys">{children}</div> : null;
  return (
    <div className="uk-pin-keys">
      {children}
      {open && <PinPad place="dialog" value={value} onChange={onChange} disabled={disabled} />}
      <PadToggle open={open} disabled={disabled} onToggle={() => openPadInDialogs(!open)} />
    </div>
  );
}

/**
 * PIN-код — один вид на всё приложение (ADR-0059, ADR-0077; замечания 23, 159, 352, 447, 449): четыре кружка без рамки,
 * набор с клавиатуры, Enter — `onSubmit` или кнопка формы. Под кружками — круглые цифры и надпись «Показать цифры» /
 * «Скрыть цифры», которая их открывает и закрывает. На входе (`place="entry"`) они открыты, в остальных местах (`place="dialog"`)
 * закрыты, пока на этом компьютере их не откроют. Других полей для PIN-кода нет. На телефоне своих цифр нет: касание
 * кружков открывает клавиатуру телефона (замечание 951).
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
  keys: ownKeys = true,
  invalid = false,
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
  /** PIN-код не подошёл: пустые кружки красные, пока не начали набирать снова. */
  invalid?: boolean;
}) {
  const keys = ownKeys && !systemKeyboard;
  const [entryPad, setEntryPad] = useState(true);
  const dialogPad = usePadInDialogs();
  const open = keys && (place === "entry" ? entryPad : dialogPad);
  const box = useRef<HTMLSpanElement>(null);
  return (
    <>
      <span ref={box} className="uk-pin-input" data-disabled={disabled ? "true" : undefined} data-invalid={invalid && value === "" ? "true" : undefined}>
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
            <span key={i} className="uk-pin-dot" data-on={i < value.length ? "true" : "false"} data-next={i === value.length ? "true" : undefined} />
          ))}
        </span>
      </span>
      {open && <PinPad place={place} value={value} onChange={onChange} disabled={disabled} />}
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
    </>
  );
}

/** Блок «Отсканируйте свой бейдж или введите PIN-код» с кружками — в окнах подтверждения и в кассе. */
export function PinBox({ children }: { children: ReactNode }) {
  const free = usePinFree();
  return (
    <div className="uk-cf__pinbox">
      <span className="uk-cf__hint">{tr(free ? "kit.pin_free" : "kit.scan_badge_or_pin")}</span>
      {children}
    </div>
  );
}
