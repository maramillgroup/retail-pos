import { useMemo } from "react";
import { NOTIFY_LEVELS, NOTIFY_SECTIONS, type IconName } from "@retail/ui-kit";
import { api, type NotificationList, type NotificationView } from "@desktop/api/client";
import { objectHref, toItem } from "@desktop/modules/notify/notify";
import { go, goBack } from "../app/nav";
import { ListScreen, type ListDef } from "../lists/ListScreen";
import { tr } from "../i18n";
import type { Tone } from "../ui/parts";

const TONES: Record<string, Tone> = { error: "bad", warning: "warn", control: "info", confirm: "ok", info: "mute" };
const ICONS: Record<string, IconName> = { sales: "sales", stock: "stock", money: "money", staff: "staff", orders: "sales", pos: "pos", customers: "user", system: "settings", assistant: "assistant" };

/** Журнал уведомлений: сдвиг вправо — «Прочитано», нажатие открывает то, о чём уведомление. */
export function Notifications({ onRead }: { onRead: () => void }) {
  const def = useMemo<ListDef<NotificationList, NotificationView>>(
    () => ({
      key: "notifications",
      icon: "bell",
      load: (env, f, q) => api.notifications(env.session, { limit: 200, q, status: f.status ?? null, section: f.section ?? null, level: f.level ?? null, from: f.from ?? null, to: f.to ?? null }),
      rows: (d) => d.items,
      id: (n) => n.id,
      group: (n) => toItem(n, false).group,
      view: (n, env) => {
        const item = toItem(n, false, undefined, env.me);
        return { title: item.title, sub: [item.time, item.sub].filter(Boolean).join(" · "), icon: ICONS[n.section] ?? "bell", iconTone: TONES[n.level], unread: !n.read };
      },
      filters: [
        { key: "period", label: tr("home.period"), period: true },
        { key: "status", label: tr("kit.status"), options: () => [["unread", tr("kit.unread")], ["read", tr("m.read")]] },
        { key: "section", label: tr("m.section"), options: () => NOTIFY_SECTIONS.map(([k, t]): [string, string] => [k, t]) },
        { key: "level", label: tr("m.level"), options: () => NOTIFY_LEVELS },
      ],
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
        const href = objectHref(n, env.me);
        if (!n.read)
          void api.readNotification(env.session, n.id).finally(() => {
            if (!href) reload();
            onRead();
          });
        if (href) go(href);
        return true;
      },
      menu: (env, reload) => [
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
      empty: tr("m.no_news"),
    }),
    [onRead],
  );
  return <ListScreen def={def} title={tr("kit.notifications")} onBack={() => goBack("#/")} />;
}
