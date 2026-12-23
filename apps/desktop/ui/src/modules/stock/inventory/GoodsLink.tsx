import { can, type StockEnv } from "../env";
import { stockHref } from "../kinds";

/** Название товара — ссылкой на карточку, если её можно открыть. */
export function GoodsLink({ env, id, name }: { env: StockEnv; id: string; name: string }) {
  return can(env, "stock.products.view") ? (
    <a className="uk-inv-link" href={stockHref("products", id)}>
      {name}
    </a>
  ) : (
    <b>{name}</b>
  );
}
