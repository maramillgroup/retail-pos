import { EmptyState, SectionTabs, type SectionTab } from "@retail/ui-kit";
import { useCrumbs } from "../../app/crumbs";
import type { Me } from "../../api/client";
import { Chat } from "./Chat";
import { Knowledge } from "./Knowledge";
import { Tickets } from "./Tickets";
import { CHAT_HASH, KB_HASH, TICKETS_HASH, assistantRoute } from "./links";
import { tr } from "../../i18n";

/**
 * Раздел «Помощник» (ТЗ §9.8; ADR-0069; макеты AssistChat, Knowledge, Tickets): «Чат», «База знаний», «Обращения».
 * База знаний открыта каждому сотруднику, чат и обращения — по правам роли.
 */
export function AssistantSection({ session, me, hash, onLock }: { session: string; me: Me; hash: string; onLock: (reason: string | null) => void }) {
  const chat = me.permissions.includes("ai.chat");
  const tickets = me.permissions.includes("ai.tickets.all");
  const asked = assistantRoute(hash);
  const route = asked.tab === "chat" && !chat ? assistantRoute(KB_HASH) : asked;
  const tabs: SectionTab[] = [
    ...(chat ? [{ key: "chat", label: tr("assistant.chat"), href: CHAT_HASH }] : []),
    { key: "kb", label: tr("assistant.kb"), href: KB_HASH },
    ...(tickets ? [{ key: "tickets", label: tr("assistant.tickets"), href: TICKETS_HASH }] : []),
  ];
  // Статья, раздел базы знаний и обращение задают путь сами.
  const own = route.tab === "chat" || (route.tab === "kb" ? !route.section && !route.article : !route.id);
  useCrumbs([{ label: tr("settings.assistant"), href: CHAT_HASH }, { label: tabs.find((t) => t.key === route.tab)?.label ?? "" }], own);
  return (
    <section className="uk-scr-page">
      <SectionTabs label={tr("assistant.sections")} tabs={tabs} current={route.tab} />
      {route.tab === "chat" ? (
        <Chat session={session} id={route.id} human={tickets} onLock={onLock} />
      ) : route.tab === "kb" ? (
        <Knowledge session={session} section={route.section} article={route.article} chat={chat} onLock={onLock} />
      ) : tickets ? (
        <Tickets session={session} me={me} id={route.id} onLock={onLock} />
      ) : (
        <EmptyState text={tr("assistant.no_right_tickets")} />
      )}
    </section>
  );
}
