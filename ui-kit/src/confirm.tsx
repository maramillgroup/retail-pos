import { Button, SelectBox } from "./components";
import { useBackdropClose } from "./backdrop";
import { createContext, useContext, useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { Icon } from "./icons";
import { useScanner } from "./scanner";
import { usePinDone } from "./pin-done";
import { PIN_FREE, PIN_LENGTH, PinBox, PinEntry, pinRound, usePinFree } from "./pin";
import { tr } from "./i18n";
import { NoBreak } from "./nobreak";

const OTHER = tr("kit.other");

/** Подтверждение для сервера: PIN сотрудника, его бейдж (ТЗ 4.3), Face ID на телефоне (ADR-0096) или разрешение с телефона (ADR-0121). */
export type ConfirmBy = { by: "pin"; pin: string; user_id: string | null } | { by: "badge"; code: string } | { by: "face"; code: string } | { by: "asked"; ask: string };

/**
 * Кто может подтвердить: сотрудники магазина, вошедший и обновление списка — даёт программа (`app/ConfirmStaff.tsx`).
 * Пока список не загружен, в нём один вошедший и `loading`: выбор сотрудника уже на месте, окно не прыгает (замечание 104).
 */
export interface ConfirmPeople {
  loading?: boolean;
  /** `rights` — коды прав, которые этот сотрудник может подтвердить; пока не известны — нет. */
  people: { id: string; label: string; rights?: string[]; name?: string; /** Пределы из карточки сотрудника; `null` — без предела. */ discount_max?: number | null; return_max?: number | null }[];
  me: string;
  refresh: () => void;
}
export const ConfirmPeopleContext = createContext<ConfirmPeople | null>(null);

/**
 * Face ID этого телефона (ADR-0096) — даёт программа телефона; на компьютере его нет. `user` — чей включён: телефон
 * узнаёт только этого сотрудника, поэтому кнопка есть, только когда подтверждает он. `ask` — код для сервера; `signal` — ждать
 * телефон больше незачем.
 */
export interface FaceConfirm {
  user: string;
  label: string;
  icon: "face" | "finger";
  ask: (signal?: AbortSignal) => Promise<string>;
}
export const FaceConfirmContext = createContext<FaceConfirm | null>(null);

/** Камера телефона вместо сканера бейджей — даёт программа телефона; код получает открытое окно (`sendBadge`). */
export const BadgeCameraContext = createContext<(() => void) | null>(null);

/**
 * «Подтвердить по Face ID» под полем PIN-кода; `who` — кто выбран в окне. Face ID этого сотрудника на телефоне нет —
 * вместо него бейдж камерой (замечание 1113).
 */
export function FaceButton({ who, disabled, onAsk }: { who: string | undefined; disabled?: boolean; onAsk: (ask: () => Promise<ConfirmBy>) => void }) {
  const face = useContext(FaceConfirmContext);
  const camera = useContext(BadgeCameraContext);
  // У круглых цифр телефона эта же кнопка стоит слева от «0» (`PinCorner`); без PIN-кодов цифр нет — она здесь.
  const free = usePinFree();
  if (pinRound() && !free) return null;
  if (!face || face.user !== who)
    return (
      camera && (
        <button type="button" className="uk-cf__face" disabled={disabled} onClick={camera}>
          <Icon name="barcode" size={24} />
          {tr("kit.scan_badge")}
        </button>
      )
    );
  return (
    <button type="button" className="uk-cf__face" disabled={disabled} onClick={() => onAsk(async () => ({ by: "face", code: await face.ask() }))}>
      <Icon name={face.icon} size={24} />
      {face.label}
    </button>
  );
}

/** Клавиша слева от «0» у круглых цифр телефона: Face ID того, кто подтверждает, иначе бейдж камерой (ADR-0120). */
export function PinCorner({ who, disabled, onAsk }: { who: string | undefined; disabled?: boolean; onAsk: (ask: () => Promise<ConfirmBy>) => void }) {
  const face = useContext(FaceConfirmContext);
  const camera = useContext(BadgeCameraContext);
  const own = face !== null && face.user === who;
  if (!own && !camera) return null;
  return (
    <button
      type="button"
      className="uk-pinpad__key uk-pinpad__key--erase"
      aria-label={own ? face.label : tr("kit.scan_badge")}
      disabled={disabled}
      onClick={own ? () => onAsk(async () => ({ by: "face", code: await face.ask() })) : (camera ?? undefined)}
    >
      <Icon name={own ? face.icon : "barcode"} size={own ? 32 : 28} />
    </button>
  );
}

/**
 * Окно открыли на телефоне с Face ID того, кто подтверждает, — Face ID сразу, один раз и без нажатия (ADR-0120). Пока телефон
 * отвечает, окно не занято: набор PIN-кода, камера или другой сотрудник его отменяют — для этого возвращается `stop`.
 * Отказ молчит: сам, без нажатия, iPhone мог и не показать окно, кнопка остаётся. `when` — код уже можно отправить.
 */
export function useFaceAtOnce(who: string | undefined, when: boolean, onCode: (by: ConfirmBy) => void): () => void {
  const face = useContext(FaceConfirmContext);
  const free = usePinFree();
  const asked = useRef(false);
  const waiting = useRef<AbortController | null>(null);
  const send = useRef(onCode);
  send.current = onCode;
  const stop = useRef(() => {
    asked.current = true;
    waiting.current?.abort();
  }).current;
  const own = face?.user === who ? face : null;
  useEffect(() => {
    if (!own || !when || free || !pinRound() || asked.current) return;
    asked.current = true;
    const { signal } = (waiting.current = new AbortController());
    own.ask(signal).then(
      (code) => {
        if (!signal.aborted) send.current({ by: "face", code });
      },
      () => undefined,
    );
  }, [own, when, free]);
  useEffect(() => () => waiting.current?.abort(), []);
  return stop;
}

/**
 * Окно подтверждения — один вид для всех (замечание 103 к b1.6): значок, заголовок и текст по центру,
 * причина (если нужна) — до PIN-кода, «Отсканируйте свой бейдж или введите PIN-код» и поле PIN в сером блоке,
 * под ними — место под ошибку, «Отмена» / кнопка действия (красная — для опасного). Значок: бейдж — подтверждение
 * PIN-кодом, треугольник — предупреждение. `variant` оставлен для совместимости и на вид не влияет.
 * Скан бейджа подтверждает сразу. Ошибку сервера окно показывает и остаётся открытым.
 * Причина — текстом (`reasonLabel`) или из справочника (`reasons`, «Другое» — своими словами, ТЗ 7.6).
 * `blocked` — действие заранее невозможно: окно показывает причину и одну кнопку «Закрыть», без PIN (ADR-0017).
 */
export function ConfirmDialog({
  variant = "text",
  title,
  text,
  okLabel,
  noLabel = tr("kit.cancel"),
  reasonLabel,
  reasons,
  blocked,
  danger = true,
  pin = true,
  other,
  anyone = false,
  right,
  self,
  skip,
  person,
  below,
  onConfirm,
  onClose,
}: {
  variant?: "pin" | "text";
  title: string;
  text?: ReactNode;
  okLabel: string;
  /** Вместо «Отмены» — когда отменяют само действие: «Продолжить» / «Отменить загрузку» (замечание 613), «Продолжить правку» (801). */
  noLabel?: string;
  /** Подпись поля причины; без неё поля нет. */
  reasonLabel?: string;
  /** Причины из справочника для выпадающего списка; к ним добавляется «Другое». */
  reasons?: string[];
  /** Почему действие невозможно — окно только сообщает это. */
  blocked?: string;
  danger?: boolean;
  /** Без PIN — простое «Отмена / действие» (удаление черновика). */
  pin?: boolean;
  /** Третья кнопка между «Отменой» и действием: «Не сохранять» в «Сохранить изменения?» (замечание 335). */
  other?: { label: string; onClick: () => void };
  /**
   * Подтвердить может любой сотрудник с правом (на сервере `confirm_by_any`): его выбирают из списка, и PIN-код
   * сверяется с выбранным, а не с вошедшим (замечание 470). `person` — кто выбран сразу, иначе — вошедший.
   */
  anyone?: boolean;
  /** Код нужного права («owner» — владелец): в списке только те, у кого оно есть (замечание 617). */
  right?: string;
  /** Кого касается действие: он подтверждает и без права `right` — и выбран сразу (замечание 900). */
  self?: string;
  /** Кого в списке нет: кто уже на смене, того не добавляют (ADR-0128). */
  skip?: string[];
  person?: string;
  /** Под полем PIN-кода: другой способ — «Отправить запрос на телефон» (ADR-0121). */
  below?: ReactNode;
  onConfirm: (by: ConfirmBy, reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const id = useId();
  const free = usePinFree();
  const [typedCode, setCode] = useState("");
  const code = free ? PIN_FREE : typedCode;
  const [reason, setReason] = useState("");
  const [choice, setChoice] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pinRef = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const staff = useContext(ConfirmPeopleContext);
  const face = useContext(FaceConfirmContext);
  const people = anyone ? (staff?.people ?? []).filter((p) => !skip?.includes(p.id)).filter((p) => !right || p.id === self || !p.rights || p.rights.includes(right)) : [];
  const [picked, setWho] = useState<string | null>(null);
  const first = person ?? self ?? staff?.me ?? "";
  // Вошедшему подтвердить нельзя — сразу выбран тот, кому можно: владелец Face ID этого телефона, иначе первый в списке.
  const who = picked ?? (people.length === 0 || people.some((p) => p.id === first) ? first : (people.find((p) => p.id === face?.user) ?? people[0]).id);
  const refresh = staff?.refresh;
  useEffect(() => {
    if (anyone) refresh?.();
  }, [anyone, refresh]);

  // Курсор ставится один раз при открытии: перерисовка экрана не забирает его из причины или списка (замечание 467).
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    // Поля PIN-кода нет — курсор на самом окне: набранное не уходит в поле под ним (замечание 523).
    (pinRef.current ?? form.current)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus();
    };
  }, []);

  const confirms = people.length > 0 ? who : staff?.me;
  // Причину ещё не назвали — подтверждать нечего: Face ID ждёт нажатия.
  const stopFace = useFaceAtOnce(confirms, pin && !blocked && !reasons && !reasonLabel, (by) => void run(by));
  const run = async (by: ConfirmBy | (() => Promise<ConfirmBy>)) => {
    stopFace();
    if (reasons ? !choice : reasonLabel && !reason.trim()) {
      // Нет ни причины, ни PIN — одна подсказка про оба (замечание 58 к b1.2).
      const noPin = pin && typeof by !== "function" && by.by === "pin" && by.pin.length !== 4;
      setError(`${reasons ? tr("kit.choose_reason") : tr("kit.give_reason")}${noPin ? tr("kit.and_pin") : ""}`);
      return;
    }
    if (choice === OTHER && !reason.trim()) {
      setError(tr("kit.write_reason"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onConfirm(typeof by === "function" ? await by() : by, reasons && choice !== OTHER ? choice : reason.trim());
    } catch (e) {
      setCode("");
      setError(e instanceof Error ? e.message : tr("kit.do_failed"));
      // PIN-код набирают заново — курсор уже в поле, клавиатура телефона не закрывается (замечание 1107).
      if (typeof by !== "function" && by.by === "pin") pinRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  useScanner((badge) => {
    setCode("");
    if (pin && !blocked && !busy) void run({ by: "badge", code: badge });
  });

  const submit = (code: string) => {
    // Привычный Enter сразу после четвёртой цифры не отправляет код второй раз.
    if (blocked || busy) return;
    if (!pin) {
      void run({ by: "pin", pin: "", user_id: null });
      return;
    }
    // Причину проверяет `run` — вместе с PIN (замечание 58 к b1.2).
    if (code.length !== 4 && !((reasons ? !choice : reasonLabel && !reason.trim()))) {
      setError(tr("kit.pin_or_badge"));
      return;
    }
    void run({ by: "pin", pin: code, user_id: people.some((p) => p.id === who) ? who : null });
  };

  /** Причина написана — «Далее» ведёт в поле PIN-кода, если он ещё не набран. */
  const toPin = (e: ReactKeyboardEvent) => {
    if (e.key !== "Enter" || !pin || free || code.length === 4) return;
    e.preventDefault();
    pinRef.current?.focus();
  };
  const typed = (v: string) => {
    stopFace();
    setCode(v);
    // Набор убирает старую ошибку (замечание 104 к b1.6).
    if (error) setError(null);
    // Круглые цифры телефона: четвёртая подтверждает сама, как на входе (ADR-0120).
    if (pinRound() && v.length === PIN_LENGTH && !busy) submit(v);
  };
  // Кнопка действия нужна, где кроме PIN-кода есть причина: код могут набрать раньше неё.
  const byDigit = pin && !free && !reasonLabel && !reasons;
  // На компьютере — так же, но бейдж, отсканированный в поле, за PIN-код не принимается (ADR-0118).
  usePinDone(code, () => submit(code), byDigit && !blocked && !busy && !pinRound());
  const pinInput = (
    <PinEntry place="dialog" inputRef={pinRef} value={code} invalid={error !== null} onChange={typed} onReject={() => setError(tr("kit.pin_digits_only"))} corner={<PinCorner who={confirms} disabled={busy} onAsk={(ask) => void run(ask)} />} />
  );

  // Один вид для всех окон подтверждения: значок и заголовок по центру; причина — до PIN-кода (замечания 95, 103 к b1.6).
  // С PIN-кодом или причиной щелчок мимо окно не закрывает; простой вопрос и отказ — закрывает (замечание 444).
  const input = !blocked && (pin || Boolean(reasonLabel) || Boolean(reasons));
  const backdrop = useBackdropClose(input ? undefined : onClose);
  return (
    <div className="uk-cf-bg" {...backdrop}>
      <form
        ref={form}
        tabIndex={-1}
        onKeyDown={(e) => {
          // Курсор на окне: Enter подтверждает, как в поле PIN-кода; опасное без PIN-кода — только кнопкой.
          if (e.key !== "Enter" || e.repeat || e.target !== e.currentTarget || (danger && !pin)) return;
          e.preventDefault();
          submit(code);
        }}
        className={`uk-cf uk-cf--pin uk-cf--${variant}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        onSubmit={(e) => {
          e.preventDefault();
          submit(code);
        }}
      >
        {danger || !pin ? (
          <svg className={danger ? "uk-cf__icon uk-cf__icon--danger" : "uk-cf__icon"} aria-hidden="true" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3.5 2.8 19.5h18.4L12 3.5Z" />
            <path d="M12 10v4.5M12 17.2v.1" />
          </svg>
        ) : (
          <svg className="uk-cf__icon" aria-hidden="true" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="4" y="3" width="16" height="18" rx="2" />
            <circle cx="12" cy="9" r="2.5" />
            <path d="M8 15.5c.8-1.5 2.3-2.2 4-2.2s3.2.7 4 2.2M8 18.5h8" />
          </svg>
        )}
        <h2 id={id} className="uk-cf__title">
          <NoBreak text={title} />
        </h2>
        {text && <span className="uk-cf__text">{typeof text === "string" ? <NoBreak text={text} /> : text}</span>}
        {blocked && (
          <span className="uk-cf__error uk-cf__error--box" role="alert">
            {blocked}
          </span>
        )}
        {reasonLabel && !blocked && !reasons && (
          <label className="uk-cf__reason">
            <span className="uk-cf__label">{reasonLabel}</span>
            <input
              className="uk-cf__input"
              onKeyDown={toPin}
              enterKeyHint={pin ? "next" : undefined}
              value={reason}
              maxLength={500}
              onChange={(e) => {
                setReason(e.target.value);
                if (error) setError(null);
              }}
            />
          </label>
        )}
        {reasons && !blocked && (
          <div className="uk-cf__reason">
            <div className="uk-cf__reason">
              <span className="uk-cf__label">
                {reasonLabel ?? tr("kit.reason")}
                <span className="uk-sp__req" aria-hidden="true">
                  *
                </span>
              </span>
              <SelectBox
                aria-label={reasonLabel ?? tr("kit.reason")}
                value={choice}
                onChange={(e) => {
                  setChoice(e.target.value);
                  if (error) setError(null);
                }}
              >
                <option value="" disabled>{tr("kit.choose")}</option>
                {[...reasons, OTHER].map((r) => (
                  <option key={r} value={r}>
                    {/* С большой буквы, как в справочнике (замечание 58 к b1.2). */}
                    {r.charAt(0).toUpperCase() + r.slice(1)}
                  </option>
                ))}
              </SelectBox>
            </div>
            {choice === OTHER && (
              <input
                className="uk-cf__input"
                aria-label={tr("kit.own_words_reason")}
                placeholder={tr("kit.own_words")}
                onKeyDown={toPin}
                enterKeyHint={pin ? "next" : undefined}
                value={reason}
                maxLength={500}
                onChange={(e) => {
                  setReason(e.target.value);
                  if (error) setError(null);
                }}
              />
            )}
          </div>
        )}
        {pin && !blocked && (
          <PinBox>
            {(people.length > (skip ? 0 : 1) || (people.length > 0 && (staff?.loading || people[0].id !== staff?.me))) && (
              <SelectBox
                aria-label={tr("kit.employee")}
                value={who}
                onChange={(e) => {
                  setWho(e.target.value);
                  typed("");
                  pinRef.current?.focus();
                }}
              >
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </SelectBox>
            )}
            {!free && pinInput}
            <FaceButton who={confirms} disabled={busy} onAsk={(ask) => void run(ask)} />
          </PinBox>
        )}
        {pin && !blocked && below}
        {/* Место под ошибку есть заранее — окно не прыгает (замечание 104 к b1.6). */}
        {!blocked && (
          <span className="uk-cf__error" role={error || pin || reasonLabel || reasons ? "alert" : undefined}>
            {error ?? ""}
          </span>
        )}
        <div className="uk-cf__actions">
          {blocked ? (
            <Button variant="secondary" size="lg" block onClick={onClose}>
              {tr("kit.close")}
            </Button>
          ) : (
            <>
              <Button variant="secondary" size="lg" block onClick={onClose}>
                {noLabel}
              </Button>
              {other && (
                <Button variant="secondary" size="lg" block onClick={other.onClick}>
                  {other.label}
                </Button>
              )}
              {/* Нажатие не забирает курсор из поля: неверный PIN-код набирают снова (замечание 1107). */}
              {!byDigit && (
                <Button type="submit" variant={danger ? "danger" : "primary"} size="lg" block disabled={busy} onMouseDown={(e) => e.preventDefault()}>
                  {okLabel}
                </Button>
              )}
            </>
          )}
        </div>
      </form>
    </div>
  );
}
