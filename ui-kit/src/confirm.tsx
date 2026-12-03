import { useState, type ReactNode } from "react";
import { Banner, Button, Dialog, TextField } from "./components";
import { useScanner } from "./scanner";

/** Подтверждение для сервера: PIN сотрудника или его бейдж (ТЗ 4.3). */
export type ConfirmBy = { by: "pin"; pin: string; user_id: string | null } | { by: "badge"; code: string };

/**
 * Окно подтверждения опасного действия (ТЗ 8.3): текст действия, причина (если нужна), бейдж или PIN,
 * красная кнопка. Скан бейджа подтверждает сразу. Ошибку сервера окно показывает и остаётся открытым.
 */
export function ConfirmDialog({
  title,
  text,
  okLabel,
  reasonLabel,
  danger = true,
  onConfirm,
  onClose,
}: {
  title: string;
  text: ReactNode;
  okLabel: string;
  /** Подпись поля причины; без неё поля нет. */
  reasonLabel?: string;
  danger?: boolean;
  onConfirm: (by: ConfirmBy, reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const [pin, setPin] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
      setPin("");
      setError(e instanceof Error ? e.message : "Не удалось выполнить");
    } finally {
      setBusy(false);
    }
  };

  useScanner((code) => {
    if (!busy) void run({ by: "badge", code });
  });

  return (
    <Dialog title={title} onClose={onClose}>
      <form
        className="uk-confirm"
        onSubmit={(e) => {
          e.preventDefault();
          if (pin.length !== 4) {
            setError("Введите PIN-код из 4 цифр или отсканируйте бейдж");
            return;
          }
          void run({ by: "pin", pin, user_id: null });
        }}
      >
        <div className="uk-confirm__text">{text}</div>
        {reasonLabel && <TextField label={reasonLabel} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />}
        <span className="uk-field__hint">Отсканируйте свой бейдж или введите PIN-код</span>
        <TextField
          label="PIN-код"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          pin
          maxLength={4}
          placeholder="• • • •"
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
        />
        {error && <Banner kind="error">{error}</Banner>}
        <div className="uk-dialog__actions">
          <Button onClick={onClose}>Отмена</Button>
          <Button type="submit" variant={danger ? "danger" : "primary"} disabled={busy}>
            {okLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
