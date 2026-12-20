import { useEffect, useState } from "react";
import { NotifyHomeBlock } from "@retail/ui-kit";
import { api, RequestError, type NotificationList } from "../../api/client";
import { NOTIFY_LOG_HASH, objectHref, toItem } from "./notify";

/**
 * Блок «Уведомления» на Главной (макет Main; ADR-0046, задача 5) — вместо «Требует внимания»: непрочитанные,
 * «Все уведомления ›» открывает журнал; строка целиком открывает объект и отмечает уведомление прочитанным.
 */
export function HomeNotify({
  session,
  tick,
  unread,
  onLock,
  onChanged,
}: {
  session: string;
  tick: number;
  unread: number;
  onLock: (reason: string | null) => void;
  onChanged: () => void;
}) {
  const [list, setList] = useState<NotificationList | null>(null);
  useEffect(() => {
    let live = true;
    api
      .notifications(session, { unread: true, limit: 10 })
      .then((r) => live && setList(r))
      .catch((e: unknown) => {
        if (live && e instanceof RequestError && e.status === 401) onLock(null);
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, tick, unread]);
  return (
    <NotifyHomeBlock
      items={(list?.items ?? []).map((n) => toItem(n, list?.many_stores ?? false))}
      unread={list?.unread ?? 0}
      loading={list === null}
      logHref={NOTIFY_LOG_HASH}
      onOpen={(item) => {
        const n = list?.items.find((x) => x.id === item.id);
        void api.readNotification(session, item.id).finally(onChanged);
        const href = n ? objectHref(n) : null;
        if (href) window.location.hash = href;
      }}
    />
  );
}
