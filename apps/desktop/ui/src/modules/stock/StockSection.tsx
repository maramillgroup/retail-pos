import { useEffect, useState } from "react";
import { SectionTabs, type SectionTab } from "@retail/ui-kit";
import { useCrumbs } from "../../app/crumbs";
import { DocPage } from "./pages/DocPage";
import { Labels } from "./labels/Labels";
import { ReceiptList } from "./pages/ReceiptList";
import { RevalueList } from "./pages/RevalueList";
import { WriteoffList } from "./pages/WriteoffList";
import { WriteoffDoc } from "./writeoff/WriteoffDoc";
import { RevalueDoc } from "./revalue/RevalueDoc";
import { ReceiptDoc } from "./receipt/ReceiptDoc";
import { ImportExcel } from "./receipt/ImportExcel";
import { Suppliers } from "./suppliers/Suppliers";
import { Places } from "./places/Places";
import { ProductCard } from "./products/ProductCard";
import { Products } from "./products/Products";
import { can, type StockEnv } from "./env";
import { KINDS, hashParam, stockHref, stockRoute } from "./kinds";
import "./stock.css";

/**
 * Раздел «Склад» (ТЗ 9.4, макет SectionTabs): вкладки как на холсте; экраны, которых ещё нет, — с плашкой
 * «скоро» (ADR-0014). Этикетки по документу открываются из документа и «Поделиться», не вкладкой.
 * Адрес — `#/stock/<вкладка>/<документ>`.
 */
export function StockSection(env: StockEnv) {
  const [route, setRoute] = useState(() => stockRoute(window.location.hash));
  useEffect(() => {
    const onHash = () => setRoute(stockRoute(window.location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const doc = (k: keyof typeof KINDS) => can(env, KINDS[k].draft) || can(env, KINDS[k].post);
  const tabs: SectionTab[] = [
    ...(can(env, "stock.products.view") ? [{ key: "products", label: "Товары", href: stockHref("products") }] : []),
    ...(doc("receipts") ? [{ key: "receipts", label: KINDS.receipts.tab, href: stockHref("receipts") }] : []),
    ...(doc("writeoffs") ? [{ key: "writeoffs", label: KINDS.writeoffs.tab, href: stockHref("writeoffs") }] : []),
    ...(doc("receipts") ? [{ key: "inventory", label: "Инвентаризация" }, { key: "places", label: "Места хранения", href: stockHref("places") }] : []),
    ...(doc("revaluations") ? [{ key: "revaluations", label: KINDS.revaluations.tab, href: stockHref("revaluations") }] : []),
    ...(doc("receipts") ? [{ key: "suppliers", label: "Поставщики", href: stockHref("suppliers") }] : []),
  ];
  const open = route.tab === "labels" || tabs.some((t) => t.key === route.tab && t.href) ? route.tab : null;
  const title =
    open === "labels" ? "Этикетки" : open === "products" ? "Товары" : open === "suppliers" ? "Поставщики" : open === "places" ? "Места хранения" : open ? KINDS[open].tab : null;
  // Приход задаёт путь сам: «Склад › Приход › Приход № 13».
  // Печать этикеток — тоже сама: «Склад › Переоценка › Печать этикеток».
  // Карточка товара — тоже сама: «Склад › Товары › Ботильоны замша, чёрные».
  const ownDoc = (open === "receipts" && Boolean(route.id)) || open === "labels" || (open === "products" && Boolean(route.id));
  useCrumbs(
    title ? [{ label: "Склад", href: "#/stock" }, ...(route.id ? [{ label: title, href: stockHref(open ?? "receipts") }] : [{ label: title }])] : [{ label: "Склад" }],
    !ownDoc,
  );

  return (
    <section className="page">
      {!route.id && open !== "labels" && <SectionTabs label="Разделы склада" tabs={tabs} current={open ?? ""} />}
      {open === "labels" ? (
        <Labels
          key={route.id ?? window.location.hash}
          env={env}
          docId={route.id}
          from={hashParam(window.location.hash, "from")}
          productId={hashParam(window.location.hash, "product")}
          skus={hashParam(window.location.hash, "skus")?.split(",").filter(Boolean) ?? []}
        />
      ) : open === null ? null : open === "suppliers" ? (
        <Suppliers env={env} />
      ) : open === "places" ? (
        <Places env={env} />
      ) : open === "products" && route.id ? (
        <ProductCard key={route.id} env={env} id={route.id} />
      ) : open === "products" ? (
        <Products env={env} />
      ) : route.id && open === "receipts" && route.sub === "excel" ? (
        <ImportExcel key={route.id} env={env} id={route.id} />
      ) : route.id && open === "receipts" ? (
        <ReceiptDoc key={route.id} env={env} id={route.id} />
      ) : route.id && open === "writeoffs" ? (
        <WriteoffDoc key={route.id} env={env} id={route.id} />
      ) : route.id && open === "revaluations" ? (
        <RevalueDoc key={route.id} env={env} id={route.id} />
      ) : route.id ? (
        <DocPage key={route.id} env={env} kind={open} id={route.id} />
      ) : open === "receipts" ? (
        <ReceiptList env={env} />
      ) : open === "writeoffs" ? (
        <WriteoffList env={env} />
      ) : (
        <RevalueList env={env} />
      )}
    </section>
  );
}
