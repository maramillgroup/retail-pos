import type { AiSource } from "../../api/client";
import { partnersHref } from "../partners/links";

export const CHAT_HASH = "#/assistant";
export const KB_HASH = "#/assistant/kb";
export const TICKETS_HASH = "#/assistant/tickets";

export const chatHref = (id: string) => `${CHAT_HASH}/chat/${id}`;
export const kbSectionHref = (code: string) => `${KB_HASH}/section/${code}`;
export const kbHref = (key: string) => `${KB_HASH}/article/${key}`;
export const ticketHref = (id: string) => `${TICKETS_HASH}/${id}`;

/** Экран раздела по адресу. */
export type Route =
  | { tab: "chat"; id: string | null }
  | { tab: "kb"; section: string | null; article: string | null }
  | { tab: "tickets"; id: string | null };

export function assistantRoute(hash: string): Route {
  const [, , tab, a, b] = hash.split("?")[0]?.split("/") ?? [];
  if (tab === "kb") return { tab, section: a === "section" ? (b ?? null) : null, article: a === "article" ? (b ?? null) : null };
  if (tab === "tickets") return { tab, id: a ?? null };
  return { tab: "chat", id: tab === "chat" ? (a ?? null) : null };
}

/** Раздел программы, из которого взяты данные ответа. */
export function sourceHref(s: AiSource): string | null {
  switch (s.kind) {
    case "product":
      return s.id && `#/stock/products/${s.id}`;
    case "article":
      return s.id && kbHref(s.id);
    case "checks":
      return "#/sales";
    case "shifts":
      return "#/money";
    case "products":
    case "receipts":
    case "writeoffs":
    case "revaluations":
      return `#/stock/${s.kind}`;
    case "suppliers":
      return partnersHref("suppliers");
    default:
      return null;
  }
}

/** Черновик из ответа Помощника. */
export const cardHref = (kind: string, id: string) => `#/stock/${kind === "receipt" ? "receipts" : "writeoffs"}/${id}`;

/**
 * Текст, с которым открывается другой экран раздела: вопрос из статьи — в чат, переписка — в обращение. Отправляет его
 * сам сотрудник.
 */
let handed: { to: "chat" | "ticket"; text: string } | null = null;

export function handOver(to: "chat" | "ticket", text: string) {
  handed = { to, text };
}

export function takeHanded(to: "chat" | "ticket"): string | null {
  if (handed?.to !== to) return null;
  const { text } = handed;
  handed = null;
  return text;
}
