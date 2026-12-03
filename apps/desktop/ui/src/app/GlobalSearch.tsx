import { useEffect, useRef, useState } from "react";
import { Icon, formatMoney } from "@retail/ui-kit";
import { api, RequestError, type StockProduct } from "../api/client";

/**
 * Поиск по всему приложению в верхней полосе (макет TopBar): Ctrl K (⌘ K) — в поле.
 * В вехе В1 ищет товары по названию, артикулу и штрихкоду с остатком по размерам;
 * чеки, клиенты и документы добавятся вместе с их разделами (модуль search, В6).
 */
export function GlobalSearch({ session, enabled, onLock }: { session: string; enabled: boolean; onLock: () => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<StockProduct[] | null>(null);
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        input.current?.focus();
        setOpen(true);
      }
    };
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, []);

  useEffect(() => {
    if (!enabled || q.trim().length < 2) {
      setFound(null);
      return;
    }
    const t = window.setTimeout(() => {
      api
        .searchProducts(session, q.trim())
        .then(setFound)
        .catch((e: unknown) => {
          if (e instanceof RequestError && e.status === 401) onLock();
          setFound([]);
        });
    }, 300);
    return () => window.clearTimeout(t);
  }, [q, session, enabled, onLock]);

  return (
    <div className="gsearch" ref={box}>
      <label className="gsearch__field">
        <Icon name="search" size={16} />
        <input
          ref={input}
          type="search"
          aria-label="Поиск по всему приложению"
          placeholder="Товар, чек, клиент, документ"
          value={q}
          disabled={!enabled}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setOpen(false);
              input.current?.blur();
            }
          }}
        />
        <kbd className="gsearch__kbd">Ctrl K</kbd>
      </label>
      {open && found !== null && (
        <div className="gsearch__drop" role="listbox" aria-label="Найдено">
          {found.length === 0 ? (
            <span className="gsearch__empty">Ничего не найдено</span>
          ) : (
            found.slice(0, 8).map((p) => (
              <div key={p.product_id} className="gsearch__item" role="option" aria-selected="false">
                <span className="gsearch__name">{p.name}</span>
                <span className="gsearch__sub">
                  арт. {p.article} · {formatMoney(p.sale_price)}
                  {p.location_code ? ` · ${p.location_code}` : ""}
                </span>
                <span className="gsearch__sub">
                  {p.skus
                    .filter((s) => s.qty > 0)
                    .map((s) => `${s.size_label ?? "без размера"}: ${s.qty}`)
                    .join(" · ") || "нет в наличии"}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
