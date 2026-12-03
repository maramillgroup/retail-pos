import { useEffect, useState } from "react";
import { DocList } from "./pages/DocList";
import { DocPage } from "./pages/DocPage";
import { Labels } from "./pages/Labels";
import { can, type StockEnv } from "./env";
import { KINDS, stockHref, stockRoute } from "./kinds";
import "./stock.css";

interface Tab {
  key: string;
  label: string;
  href: string | null;
  show: boolean;
}

/**
 * Раздел «Склад» (ТЗ 9.4; макет SectionTabs): вкладки списков; на документе и печати этикеток вкладок нет —
 * путь показывает верхняя полоса. Адрес — `#/stock/<вкладка>/<документ>`.
 */
export function StockSection(env: StockEnv) {
  const [route, setRoute] = useState(() => stockRoute(window.location.hash));
  useEffect(() => {
    const onHash = () => setRoute(stockRoute(window.location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const docs = (k: keyof typeof KINDS) => can(env, KINDS[k].draft) || can(env, KINDS[k].post);
  const tabs: Tab[] = [
    { key: "products", label: "Товары", href: null, show: can(env, "stock.products.view") },
    { key: "receipts", label: "Приход", href: stockHref("receipts"), show: docs("receipts") },
    { key: "writeoffs", label: "Списание", href: stockHref("writeoffs"), show: docs("writeoffs") },
    { key: "inventory", label: "Инвентаризация", href: null, show: can(env, "stock.inventory.count") },
    { key: "places", label: "Места хранения", href: null, show: can(env, "stock.places.manage") },
    { key: "revaluations", label: "Переоценка", href: stockHref("revaluations"), show: docs("revaluations") },
    { key: "suppliers", label: "Поставщики", href: null, show: can(env, "stock.suppliers.manage") },
  ].filter((t) => t.show);
  const first = tabs.find((t) => t.href)?.key ?? "receipts";
  const tab = route.tab === "labels" || tabs.some((t) => t.key === route.tab && t.href) ? route.tab : first;

  if (tab === "labels") return <Labels env={env} docId={route.id} />;
  if (tab !== "receipts" && tab !== "writeoffs" && tab !== "revaluations") return null;
  if (route.id) return <DocPage key={route.id} env={env} kind={tab} id={route.id} />;
  return (
    <section className="page">
      <nav className="stabs" aria-label="Разделы склада">
        {tabs.map((t) =>
          t.href ? (
            <a key={t.key} href={t.href} className="stabs__tab" aria-current={t.key === tab ? "page" : undefined}>
              {t.label}
            </a>
          ) : (
            <span key={t.key} className="stabs__tab stabs__tab--soon" aria-disabled="true">
              {t.label}
              <span className="uk-soon">скоро</span>
            </span>
          ),
        )}
      </nav>
      <DocList key={tab} env={env} kind={tab} />
    </section>
  );
}
