import { fold } from "@retail/ui-kit";
import { tr } from "../../i18n";

interface Goods {
  article: string;
  factory_article?: string | null;
}

/** «арт. 7354 · зав. арт. AB-12»: заводской — когда указан (ADR-0083). */
export function goodsArticles(p: Goods): string {
  return [tr("common.article_short", { article: p.article }), p.factory_article ? tr("common.factory_short", { article: p.factory_article }) : ""].filter(Boolean).join(" · ");
}

/** Набран точно артикул, заводской артикул или штрихкод этого товара. */
export function exactGoods(p: Goods & { skus: { barcode: string | null }[] }, q: string): boolean {
  return fold(p.article) === fold(q) || Boolean(p.factory_article && fold(p.factory_article) === fold(q)) || p.skus.some((s) => s.barcode === q);
}
