/** Код подключения из ссылки `/phone/?s=<магазин>#c=<код>` (ADR-0117). Знак `#` браузер серверу не передаёт. */
export function readLink(text: string): { shop: string; code: string } | null {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const shop = url.searchParams.get("s");
  const code = /^#c=(\d{6})$/.exec(url.hash)?.[1];
  return shop && code ? { shop, code } : null;
}

/** Какой магазин: из адреса страницы или запомненный раньше; `null` — телефон открыл общую страницу. */
export function knownShop(): string | null {
  return new URLSearchParams(window.location.search).get("s") || /(?:^|;\s*)shop=([^;]+)/.exec(document.cookie)?.[1] || null;
}
