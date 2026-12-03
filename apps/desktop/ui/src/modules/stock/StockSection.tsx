import { useEffect, useState } from "react";
import { DocList } from "./pages/DocList";
import { DocPage } from "./pages/DocPage";
import { Labels } from "./pages/Labels";
import { can, type StockEnv } from "./env";
import { KINDS, stockHref, stockRoute, type StockTab } from "./kinds";
import "./stock.css";

/** Раздел «Склад» (ТЗ 9.4): вкладки документов и печать этикеток; адрес — `#/stock/<вкладка>/<документ>`. */
export function StockSection(env: StockEnv) {
  const [route, setRoute] = useState(() => stockRoute(window.location.hash));
  useEffect(() => {
    const onHash = () => setRoute(stockRoute(window.location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const tabs: [StockTab, string][] = [
    ["receipts", KINDS.receipts.tab],
    ["writeoffs", KINDS.writeoffs.tab],
    ...(can(env, KINDS.revaluations.draft) || can(env, "stock.revalue.post") ? ([["revaluations", KINDS.revaluations.tab]] as [StockTab, string][]) : []),
    ...(can(env, "stock.labels.print") ? ([["labels", "Этикетки"]] as [StockTab, string][]) : []),
  ];
  const tab = tabs.some(([t]) => t === route.tab) ? route.tab : "receipts";

  return (
    <section className="page">
      <nav className="tabs" aria-label="Склад">
        {tabs.map(([t, title]) => (
          <a key={t} href={stockHref(t)} className="tabs__tab" aria-current={t === tab ? "page" : undefined}>
            {title}
          </a>
        ))}
      </nav>
      {tab === "labels" ? (
        <Labels env={env} docId={route.id} />
      ) : route.id ? (
        <DocPage key={route.id} env={env} kind={tab} id={route.id} />
      ) : (
        <DocList key={tab} env={env} kind={tab} />
      )}
    </section>
  );
}
