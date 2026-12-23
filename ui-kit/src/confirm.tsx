import { Button, SelectBox } from "./components";
import { useBackdropClose } from "./backdrop";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useScanner } from "./scanner";
import { PinEntry } from "./pin";
import { tr } from "./i18n";

const OTHER = tr("kit.other");

/** Подтверждение для сервера: PIN сотрудника или его бейдж (ТЗ 4.3). */
export type ConfirmBy = { by: "pin"; pin: string; user_id: string | null } | { by: "badge"; code: string };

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
  reasonLabel,
  reasons,
  blocked,
  danger = true,
  pin = true,
  top,
  other,
  onConfirm,
  onClose,
}: {
  variant?: "pin" | "text";
  title: string;
  text?: ReactNode;
  okLabel: string;
  /** Подпись поля причины; без неё поля нет. */
  reasonLabel?: string;
  /** Причины из справочника для выпадающего списка; к ним добавляется «Другое». */
  reasons?: string[];
  /** Почему действие невозможно — окно только сообщает это. */
  blocked?: string;
  danger?: boolean;
  /** Без PIN — простое «Отмена / действие» (удаление черновика). */
  pin?: boolean;
  /** Поверх окон кассы (PIN в кассе — тот же компонент, замечание 352). */
  top?: boolean;
  /** Третья кнопка между «Отменой» и действием: «Не сохранять» в «Сохранить изменения?» (замечание 335). */
  other?: { label: string; onClick: () => void };
  onConfirm: (by: ConfirmBy, reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const id = useId();
  const [code, setCode] = useState("");
  const [reason, setReason] = useState("");
  const [choice, setChoice] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pinRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    pinRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus();
    };
  }, [onClose]);

  const run = async (by: ConfirmBy) => {
    if (reasons ? !choice : reasonLabel && !reason.trim()) {
      // Нет ни причины, ни PIN — одна подсказка про оба (замечание 58 к b1.2).
      const noPin = pin && by.by === "pin" && code.length !== 4;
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
      await onConfirm(by, reasons && choice !== OTHER ? choice : reason.trim());
    } catch (e) {
      setCode("");
      setError(e instanceof Error ? e.message : tr("kit.do_failed"));
    } finally {
      setBusy(false);
    }
  };

  useScanner((badge) => {
    if (pin && !blocked && !busy) void run({ by: "badge", code: badge });
  });

  const submit = () => {
    if (blocked) return;
    if (!pin) {
      void run({ by: "pin", pin: "", user_id: null });
      return;
    }
    // Причину проверяет `run` — вместе с PIN (замечание 58 к b1.2).
    if (code.length !== 4 && !((reasons ? !choice : reasonLabel && !reason.trim()))) {
      setError(tr("kit.pin_or_badge"));
      return;
    }
    void run({ by: "pin", pin: code, user_id: null });
  };

  const typed = (v: string) => {
    setCode(v);
    // Набор убирает старую ошибку (замечание 104 к b1.6).
    if (error) setError(null);
  };
  const pinInput = (
    <PinEntry place="dialog" inputRef={pinRef} big value={code} onChange={typed} onReject={() => setError(tr("kit.pin_digits_only"))} />
  );

  // Один вид для всех окон подтверждения: значок и заголовок по центру; причина — до PIN-кода (замечания 95, 103 к b1.6).
  const backdrop = useBackdropClose(onClose);
  return (
    <div className="uk-cf-bg" data-top={top ? "true" : undefined} {...backdrop}>
      <form
        className={`uk-cf uk-cf--pin uk-cf--${variant}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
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
          {title}
        </h2>
        {text && <span className="uk-cf__text">{text}</span>}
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
                <option value="">{tr("kit.choose")}</option>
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
          <div className="uk-cf__pinbox">
            <span className="uk-cf__hint">{tr("kit.scan_badge_or_pin")}</span>
            {pinInput}
          </div>
        )}
        {/* Место под ошибку есть заранее — окно не прыгает (замечание 104 к b1.6). */}
        {!blocked && (pin || reasonLabel || reasons) && (
          <span className="uk-cf__error" role="alert">
            {error ?? ""}
          </span>
        )}
        {!blocked && !pin && !reasonLabel && !reasons && error && (
          <span className="uk-cf__error" role="alert">
            {error}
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
                {tr("kit.cancel")}
              </Button>
              {other && (
                <Button variant="secondary" size="lg" block onClick={other.onClick}>
                  {other.label}
                </Button>
              )}
              <Button type="submit" variant={danger ? "danger" : "primary"} size="lg" block disabled={busy}>
                {okLabel}
              </Button>
            </>
          )}
        </div>
      </form>
    </div>
  );
}
