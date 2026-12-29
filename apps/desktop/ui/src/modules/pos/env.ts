import type { ConfirmBy } from "@retail/ui-kit";
import { RequestError, type Confirmation, type Me } from "../../api/client";
import { tr } from "../../i18n";
import type { TillNotes } from "../notify/till";

export interface PosEnv {
  session: string;
  me: Me;
  onLock: (reason: string | null) => void;
  /** «Сменить сотрудника» на общем устройстве — экран входа. */
  onSwitch?: () => void;
  /** Уведомления кассы; нет — в кассе они не показываются. */
  notes?: TillNotes;
}

/** Текст ошибки сервера; `null` — вход устарел, показан экран входа. */
export function errText(env: Pick<PosEnv, "onLock">, e: unknown, fallback: string): string | null {
  if (e instanceof RequestError && e.status === 401) {
    env.onLock(null);
    return null;
  }
  if (e instanceof RequestError && e.offline) return tr("pos.offline_retry_later");
  return e instanceof RequestError ? e.message : fallback;
}

export function confirmation(by: ConfirmBy): Confirmation {
  return by;
}
