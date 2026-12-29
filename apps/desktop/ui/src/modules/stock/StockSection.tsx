import { useEffect, useState } from "react";
import { EmptyState, SectionTabs, type SectionTab } from "@retail/ui-kit";
import { useCrumbs } from "../../app/crumbs";
import { ReceiptList } from "./pages/ReceiptList";
import { RevalueList } from "./pages/RevalueList";
import { WriteoffList } from "./pages/WriteoffList";
import { WriteoffDoc } from "./writeoff/WriteoffDoc";
import { RevalueDoc } from "./revalue/RevalueDoc";
import { ReceiptDoc } from "./receipt/ReceiptDoc";
import { ImportExcel } from "./receipt/ImportExcel";
import { Suppliers } from "./suppliers/Suppliers";
import { Places } from "./places/Places";
import { Inventory } from "./inventory/Inventory";
import { InventoryDoc } from "./inventory/InventoryDoc";
import { ProductCard } from "./products/ProductCard";
import { Products } from "./products/Products";
import { History } from "../history/History";
import { historyTab } from "../history/model";
import { can, type StockEnv } from "./env";
import { KINDS, stockHref, stockRoute, type StockTab } from "./kinds";
import { tr } from "../../i18n";

/** Вкладки раздела по правам — их же находит общий поиск. */
export function stockTabs(env: Pick<StockEnv, "me">): (SectionTab & { href: string })[] {
  const doc = (k: keyof typeof KINDS) => can(env, KINDS[k].draft) || can(env, KINDS[k].post);
  const tabs = [
    ...(can(env, "stock.products.view") ? [{ key: "products", label: tr("common.goods"), href: stockHref("products") }] : []),
    ...(doc("receipts") ? [{ key: "receipts", label: KINDS.receipts.tab, href: stockHref("receipts") }] : []),
    ...(doc("writeoffs") ? [{ key: "writeoffs", label: KINDS.writeoffs.tab, href: stockHref("writeoffs") }] : []),
    ...(can(env, "stock.inventory.count") || can(env, "stock.inventory.post") ? [{ key: "inventory", label: tr("common.inventory"), href: stockHref("inventory") }] : []),
    // Справочники — и тем, кто принимает товар, и тем, кто их ведёт (ADR-0081).
    ...(doc("receipts") || can(env, "stock.places.manage") ? [{ key: "places", label: tr("common.storage_places"), href: stockHref("places") }] : []),
    ...(doc("revaluations") ? [{ key: "revaluations", label: KINDS.revaluations.tab, href: stockHref("revaluations") }] : []),
    ...(doc("receipts") || can(env, "stock.suppliers.manage") ? [{ key: "suppliers", label: tr("common.suppliers"), href: stockHref("suppliers") }] : []),
  ];
  return tabs.length ? [...tabs, historyTab("stock")] : tabs;
}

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

  const tabs = stockTabs(env);
  const open = tabs.some((t) => t.key === route.tab && t.href) ? route.tab : null;
  const names: Record<StockTab, string> = {
    products: tr("common.goods"),
    suppliers: tr("common.suppliers"),
    places: tr("common.storage_places"),
    inventory: tr("common.inventory"),
    receipts: KINDS.receipts.tab,
    writeoffs: KINDS.writeoffs.tab,
    revaluations: KINDS.revaluations.tab,
    history: tr("common.history"),
  };
  const title = open ? names[open] : null;
  // Приход задаёт путь сам: «Склад › Приход › Приход № 13».
  // Карточка товара — тоже сама: «Склад › Товары › Ботильоны замша, чёрные».
  const ownDoc = Boolean(route.id) && (open === "receipts" || open === "products" || open === "inventory");
  useCrumbs(
    title ? [{ label: tr("kit.stock"), href: "#/stock" }, ...(route.id ? [{ label: title, href: stockHref(open ?? "receipts") }] : [{ label: title }])] : [{ label: tr("kit.stock") }],
    !ownDoc,
  );

  return (
    <section className="uk-scr-page">
      {!route.id && <SectionTabs label={tr("stock.stock_sections")} tabs={tabs} current={open ?? ""} />}
      {open === null ? (
        // Ссылка на экран, закрытый для роли: пустое место без слов — не ответ (замечание 575).
        <EmptyState text={tr("common.closed_for_role")} />
      ) : open === "history" ? (
        <History session={env.session} part="stock" title={tr("kit.stock")} storeName={env.me.store_name} onLock={env.onLock} />
      ) : open === "suppliers" ? (
        <Suppliers env={env} />
      ) : open === "places" ? (
        <Places env={env} />
      ) : open === "inventory" && route.id ? (
        <InventoryDoc key={route.id} env={env} id={route.id} />
      ) : open === "inventory" ? (
        <Inventory env={env} />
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
