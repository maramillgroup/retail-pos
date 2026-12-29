import { useMemo } from "react";
import type { IconName } from "@retail/ui-kit";
import { api, type NotificationList, type NotificationView } from "@desktop/api/client";
import { NO_LOG_FILTERS, logFilters, logQuery, type LogFilters } from "@desktop/modules/notify/logFilters";
import { NEWS_EVENT, toItem } from "@desktop/modules/notify/notify";
import { go, goBack } from "../app/nav";
import { noteHref } from "../app/push";
import { ListScreen, type ListDef } from "../lists/ListScreen";
import { tr, trForms } from "../i18n";
import type { Tone } from "../ui/parts";

const TONES: Record<string, Tone> = { error: "bad", warning: "warn", control: "info", confirm: "ok", info: "mute" };
const ICONS: Record<string, IconName> = { sales: "sales", stock: "stock", money: "money", staff: "staff", orders: "sales", pos: "pos", customers: "user", system: "settings", assistant: "assistant" };

/** Журнал уведомлений: сдвиг вправо — «Прочитано», нажатие открывает то, о чём уведомление. */
export function Notifications({ onRead }: { onRead: () => void }) {
  const def = useMemo<ListDef<NotificationList, NotificationView, LogFilters>>(
    () => ({
      key: "notifications",
      icon: "bell",
      load: (env, f, q) => api.notifications(env.session, logQuery(f, q)),
      reloadOn: NEWS_EVENT,
      rows: (d) => d.items,
      id: (n) => n.id,
      group: (n) => toItem(n, false).group,
      view: (n, env) => {
        const item = toItem(n, false, undefined, env.me);
        return { title: item.title, sub: [item.time, item.sub].filter(Boolean).join(" · "), icon: ICONS[n.section] ?? "bell", iconTone: TONES[n.level], unread: !n.read };
      },
      filter: { none: NO_LOG_FILTERS, forms: trForms("notify.notification_forms"), fields: logFilters },
      left: (n, env, reload) => [
        {
          key: "read",
          label: tr("m.read"),
          icon: "readAll",
          tone: "main",
          run: () =>
            void api.readNotification(env.session, n.id).finally(() => {
              reload();
              onRead();
            }),
        },
      ],
      onTap: (n, env, reload) => {
        const href = noteHref(n, env.me);
        if (!n.read)
          void api.readNotification(env.session, n.id).finally(() => {
            if (!href) reload();
            onRead();
          });
        if (href) go(href);
        return true;
      },
      tools: (env, reload) => [
        {
          key: "all",
          label: tr("m.read_all"),
          icon: "readAll",
          run: () =>
            void api.readAllNotifications(env.session).finally(() => {
              reload();
              onRead();
            }),
        },
        { key: "settings", label: tr("m.notify_settings"), icon: "settings", run: () => go("#/settings/notify") },
      ],
      act: () => null,
      empty: tr("m.no_news"),
    }),
    [onRead],
  );
  return <ListScreen def={def} title={tr("kit.notifications")} onBack={() => goBack("#/")} />;
}
