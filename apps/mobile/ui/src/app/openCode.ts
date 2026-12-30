import { createElement } from "react";
import { ConfirmDialog, isValidGtin, todayIso } from "@retail/ui-kit";
import { RequestError, api } from "@desktop/api/client";
import { isPlaceLabel, noBarcodeText, placeOfLabel } from "@desktop/app/scan";
import { openDraftOf } from "@desktop/modules/stock/drafts";
import { tr } from "../i18n";
import { failText, type Env } from "./env";
import { go } from "./nav";

const PLACE_RIGHTS = ["stock.receipt.draft", "stock.receipt.post", "stock.places.manage"];
const isBarcode = (code: string) => /^\d+$/.test(code) && [8, 12, 13, 14].includes(code.length);
const missing = (e: unknown) => e instanceof RequestError && e.status === 404;

/**
 * Код со сканера, правила — как на компьютере (ТЗ 8.8, ADR-0027 п. 6): товар, чек, метка места, неизвестный штрихкод.
 * Набранное вручную, что на штрихкод не похоже, — например, артикул — ищет общий поиск. Пока открыт вопрос, камера ждёт.
 */
export async function openCode(env: Env, code: string): Promise<void> {
  const search = () => go(`#/search?q=${encodeURIComponent(code)}`);
  try {
    if (/^99\d{10}$/.test(code)) return go(`#/sales/checks/${(await api.checkByCode(env.session, code)).id}`);
    if (isBarcode(code) && !isValidGtin(code)) return env.toast(tr("kit.barcode_checksum_error"));
    const b = await api.barcode(env.session, code);
    go(`#/stock/products/${b.product_id}?sku=${b.sku_id}`);
  } catch (e) {
    if (!missing(e)) {
      const text = failText(env, e, tr("app.find_by_barcode_failed"));
      if (text) env.toast(text);
    } else if (isPlaceLabel(code)) openPlace(env, code);
    else if (!isBarcode(code)) search();
    // Коды «2…» из 13 цифр выдаёт сама программа — товар с таким кодом не создаётся (замечание 115 к b1.6).
    else if (env.can("stock.receipt.draft") && !/^2\d{12}$/.test(code)) await askCreate(env, code);
    else env.toast(tr("app.barcode_not_found_check_label", { code }));
  }
}

/** Метка места: на списке товаров — товары с этого места, иначе — само место (замечания 473, 821). */
function openPlace(env: Env, code: string) {
  const q = `?q=${encodeURIComponent(placeOfLabel(code))}`;
  if (/^#\/stock\/products(\?|$)/.test(window.location.hash)) go(`#/stock/products${q}`);
  else if (PLACE_RIGHTS.some(env.can)) go(`#/stock/places${q}`);
  else env.toast(noBarcodeText(code, ""));
}

/** «Создать товар с этим кодом» — в открытой приёмке сотрудника или в новой (замечание 50 к b1.2). */
const askCreate = (env: Env, code: string) =>
  new Promise<void>((done) =>
    env.show((close) => {
      const end = () => {
        close();
        done();
      };
      return createElement(ConfirmDialog, {
        title: tr("app.barcode_not_found"),
        text: tr("app.unknown_barcode_text", { unknownCode: code }),
        okLabel: tr("app.create_product_with_code"),
        pin: false,
        danger: false,
        onConfirm: async () => {
          const id =
            (await openDraftOf(env.session, "receipts", env.me.user_id)) ??
            (await api.createDocument(env.session, "receipts", { version: null, doc_date: todayIso(), supplier_id: null, supplier_doc_no: null, supplier_doc_date: null, reason_id: null, comment: null, lines: [] })).id;
          end();
          go(`#/stock/receipts/${id}?code=${encodeURIComponent(code)}`);
        },
        onClose: end,
      });
    }),
  );
