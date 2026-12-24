import { PosButton, PosCard, PosLabel, PosNote, formatMoney } from "@retail/ui-kit";
import type { CheckOrder } from "../../api/client";
import { tr } from "../../i18n";
import { orderHref, orderNo } from "../sales/orders/model";

/** Плашка «Заказ» в чеке выдачи (ADR-0072): номер, сумма и чем платить. Без заказа чек остаётся пустым. */
export function OrderPlate({ order, onDrop }: { order: CheckOrder; onDrop: () => void }) {
  return (
    <PosCard label={tr("orders.order")}>
      <PosLabel>{tr("orders.order")}</PosLabel>
      <div className="uk-rmk__cust">
        <span className="uk-rmk__cust-text">
          <b>
            <a className="uk-inv-link" href={orderHref(order.id)}>
              {tr("orders.order_no", { no: orderNo(order.number) })}
            </a>
          </b>
          <small>{[formatMoney(order.total), order.paid ? tr("orders.paid") : tr("pos.order_unpaid")].join(" · ")}</small>
        </span>
        <PosButton kind="plain" small aria-label={tr("pos.order_drop")} onClick={onDrop}>
          {tr("kit.remove")}
        </PosButton>
      </div>
      {order.paid && <PosNote small>{tr("pos.order_paid")}</PosNote>}
    </PosCard>
  );
}
