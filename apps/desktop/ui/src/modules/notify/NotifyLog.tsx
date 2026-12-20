import { useEffect, useState } from "react";
import { Banner, EmptyState, NotifyRow, Skeleton } from "@retail/ui-kit";
import { api, RequestError, type NotificationList } from "../../api/client";
import { useCrumbs } from "../../app/crumbs";
import { objectHref, toItem } from "./notify";

/**
 * «Все уведомления» — журнал за 90 дней (ADR-0046 п. 6; макет NotifyLog). Открывается из подвала центра уведомлений.
 * Поиск, фильтры и таблица по макету — задача 4.
 */
export function NotifyLog({ session, onLock, onChanged }: { session: string; onLock: (reason: string | null) => void; onChanged: () => void }) {
  const [list, setList] = useState<NotificationList | null>(null);
  const [error, setError] = useState<string | null>(null);
  useCrumbs([{ label: "Уведомления" }]);
  useEffect(() => {
    api
      .notifications(session, { days: 90, limit: 500 })
      .then(setList)
      .catch((e: unknown) => {
        if (e instanceof RequestError && e.status === 401) return onLock(null);
        setError(e instanceof RequestError ? e.message : "Не удалось загрузить уведомления");
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);
  if (error) return <Banner kind="error">{error}</Banner>;
  if (!list) return <Skeleton />;
  return (
    <section className="uk-card" aria-label="Все уведомления">
      {list.items.length === 0 ? (
        <EmptyState text="Уведомлений за 90 дней нет" />
      ) : (
        list.items.map((n) => (
          <NotifyRow
            key={n.id}
            item={toItem(n, list.many_stores)}
            onOpen={() => {
              void api.readNotification(session, n.id).finally(onChanged);
              const href = objectHref(n);
              if (href) window.location.hash = href;
            }}
          />
        ))
      )}
    </section>
  );
}
