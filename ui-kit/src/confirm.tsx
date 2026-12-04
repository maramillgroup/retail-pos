import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useScanner } from "./scanner";

/** Подтверждение для сервера: PIN сотрудника или его бейдж (ТЗ 4.3). */
export type ConfirmBy = { by: "pin"; pin: string; user_id: string | null } | { by: "badge"; code: string };

/**
 * Окно подтверждения (макеты). Два вида:
 * - `pin` — проведение (WriteoffDoc, 06-confirm-post): значок бейджа, заголовок по центру,
 *   «Отсканируйте свой бейдж или введите PIN-код», поле PIN, «Отмена» / «Подтвердить»;
 * - `text` — опасное действие (ReceiptDone, 05-confirm-unpost): заголовок, пояснение, серый блок с PIN,
 *   «Отмена» / красная кнопка действия.
 * Скан бейджа подтверждает сразу. Ошибку сервера окно показывает и остаётся открытым.
 */
export function ConfirmDialog({
  variant = "text",
  title,
  text,
  okLabel,
  reasonLabel,
  danger = true,
  pin = true,
  onConfirm,
  onClose,
}: {
  variant?: "pin" | "text";
  title: string;
  text?: ReactNode;
  okLabel: string;
  /** Подпись поля причины; без неё поля нет. */
  reasonLabel?: string;
  danger?: boolean;
  /** Без PIN — простое «Отмена / действие» (удаление черновика). */
  pin?: boolean;
  onConfirm: (by: ConfirmBy, reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const id = useId();
  const [code, setCode] = useState("");
  const [reason, setReason] = useState("");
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
    if (reasonLabel && !reason.trim()) {
      setError("Укажите причину");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onConfirm(by, reason.trim());
    } catch (e) {
      setCode("");
      setError(e instanceof Error ? e.message : "Не удалось выполнить");
    } finally {
      setBusy(false);
    }
  };

  useScanner((badge) => {
    if (pin && !busy) void run({ by: "badge", code: badge });
  });

  const submit = () => {
    if (!pin) {
      void run({ by: "pin", pin: "", user_id: null });
      return;
    }
    if (code.length !== 4) {
      setError("Введите PIN-код из 4 цифр или отсканируйте бейдж");
      return;
    }
    void run({ by: "pin", pin: code, user_id: null });
  };

  const pinInput = (
    <input
      ref={pinRef}
      className={variant === "pin" ? "uk-cf__pin uk-cf__pin--big" : "uk-cf__pin"}
      type="password"
      inputMode="numeric"
      autoComplete="off"
      maxLength={4}
      aria-label="PIN-код"
      placeholder="• • • •"
      value={code}
      onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 4))}
    />
  );

  return (
    <div className="uk-cf-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className={`uk-cf uk-cf--${variant}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {variant === "pin" && (
          <svg className="uk-cf__icon" aria-hidden="true" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="4" y="3" width="16" height="18" rx="2" />
            <circle cx="12" cy="9" r="2.5" />
            <path d="M8 15.5c.8-1.5 2.3-2.2 4-2.2s3.2.7 4 2.2M8 18.5h8" />
          </svg>
        )}
        <h2 id={id} className="uk-cf__title">
          {title}
        </h2>
        {variant === "pin" ? (
          <>
            {text && <span className="uk-cf__text">{text}</span>}
            {pin && <span className="uk-cf__text">Отсканируйте свой бейдж или введите PIN-код</span>}
            {pin && pinInput}
          </>
        ) : (
          <>
            {text && <span className="uk-cf__text">{text}</span>}
            {pin && (
              <div className="uk-cf__pinbox">
                <span className="uk-cf__hint">Отсканируйте свой бейдж или введите PIN-код</span>
                {pinInput}
              </div>
            )}
          </>
        )}
        {reasonLabel && (
          <label className="uk-cf__reason">
            <span className="uk-cf__label">{reasonLabel}</span>
            <input className="uk-cf__input" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          </label>
        )}
        {error && (
          <span className="uk-cf__error" role="alert">
            {error}
          </span>
        )}
        <div className="uk-cf__actions">
          <button type="button" className="uk-cf__btn uk-cf__btn--cancel" onClick={onClose}>
            Отмена
          </button>
          <button type="submit" className={`uk-cf__btn ${danger ? "uk-cf__btn--danger" : "uk-cf__btn--ok"}`} disabled={busy}>
            {okLabel}
          </button>
        </div>
      </form>
    </div>
  );
}
