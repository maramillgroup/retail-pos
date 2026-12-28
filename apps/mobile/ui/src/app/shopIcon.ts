import { api } from "@desktop/api/client";
import { inApp } from "./phone";

// Значок и название магазина на экране «Домой» (ADR-0111). iPhone берёт их из страницы, когда она открывается, поэтому
// подставляет сервер: по адресу `/phone/?s=<код>` или по этой же записи в cookie.
const COOKIE = "shop";
const YEAR = 31_536_000;

/** Программа открыта со значка на экране «Домой», а не вкладкой браузера. */
export const fromIcon = () => window.matchMedia("(display-mode: standalone)").matches;

/** Страница уже со значком этого магазина: у владельца их бывает несколько (ADR-0110). */
const branded = (code: string) => document.querySelector<HTMLLinkElement>('link[rel="manifest"]')?.getAttribute("href")?.includes(`/store/${code}/`) === true;

/** Запомнить магазин телефона. `true` — страницу стоит открыть заново: значок на ней ещё общий. */
export async function rememberShop(device: string): Promise<boolean> {
  if (inApp()) return false;
  const { code } = await api.phoneLink(device);
  document.cookie = `${COOKIE}=${code}; path=/phone/; max-age=${YEAR}; samesite=lax${window.location.protocol === "https:" ? "; secure" : ""}`;
  return !fromIcon() && !branded(code);
}
