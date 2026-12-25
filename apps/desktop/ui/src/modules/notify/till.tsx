import { useEffect, useState } from "react";
import { PosAlert, PosBell } from "@retail/ui-kit";
import { api, type NotificationList, type NotificationView } from "../../api/client";
import { useAllowedSections } from "../../app/security";
import { objectHref, staysInTill, toItem } from "./notify";

/** Уведомления кассы — от каркаса: счётчик и очередное новое (ADR-0084). */
export interface TillNotes {
  unread: number;
  next: NotificationView | null;
  /** Погасло само или закрыли «×»: остаётся под колокольчиком непрочитанным. */
  onClose: (id: string) => void;
  /** Прочитали — обновить счётчики. */
  onChanged: () => void;
}

const SECONDS = 7;

/** Новое уведомление в полосе кассы. Пока открыто окно (оплата, возврат), ждёт: `hold`. */
export function TillAlert({ session, notes, hold }: { session: string; notes: TillNotes; hold: boolean }) {
  const allowed = useAllowedSections();
  const n = notes.next;
  if (!n || hold) return null;
  const href = n.level === "confirm" ? null : objectHref(n, allowed);
  return (
    <PosAlert
      key={n.id}
      item={toItem(n, false, undefined, allowed)}
      seconds={staysInTill(n) ? undefined : SECONDS}
      onClose={() => notes.onClose(n.id)}
      onOpen={
        href
          ? () => {
              notes.onClose(n.id);
              void api.readNotification(session, n.id).finally(notes.onChanged);
              // Набранный чек при уходе из кассы откладывается сам (ADR-0061).
              window.location.hash = href;
            }
          : undefined
      }
    />
  );
}

/** Колокольчик кассы: только уведомления о текущей работе. */
export function TillBell({ session, notes }: { session: string; notes: TillNotes }) {
  const allowed = useAllowedSections();
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<NotificationList | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!open) return;
    let live = true;
    api
      .notifications(session, { till: true, limit: 30 })
      .then((r) => live && setList(r))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [open, session, notes.unread, tick]);
  const changed = () => {
    setTick((t) => t + 1);
    notes.onChanged();
  };
  return (
    <PosBell
      count={notes.unread}
      open={open}
      items={list && list.items.map((n) => toItem(n, list.many_stores, undefined, allowed))}
      onToggle={() => setOpen((o) => !o)}
      onOpen={(item) => {
        const n = list?.items.find((x) => x.id === item.id);
        const href = n ? objectHref(n, allowed) : null;
        void api.readNotification(session, item.id).finally(changed);
        if (!href) return;
        setOpen(false);
        window.location.hash = href;
      }}
      onReadAll={() => void api.readAllNotifications(session, null, true).finally(changed)}
    />
  );
}
