import { createElement } from "react";
import { ConfirmDialog, formatMoney, openWhatsApp } from "@retail/ui-kit";
import { api, type ExpenseView, type PlaceRow, type SupplierRow } from "@desktop/api/client";
import { RIGHT, needsPin } from "@desktop/app/security";
import { failText, type Env } from "../app/env";
import { CheckPrint } from "../cards/CheckPrint";
import { tr } from "../i18n";
import type { SwipeAction } from "../ui/Row";

/** Действия, у которых на компьютере нет своей кнопки в шапке записи: одни и те же в сдвиге строки и внизу карточки. */

export const say = (env: Env, e: unknown, text: string) => {
  const t = failText(env, e, text);
  if (t) env.toast(t);
};

export const callAction = (phone: string): SwipeAction => ({ key: "call", label: tr("m.call"), icon: "call", tone: "main", run: () => window.open(`tel:${phone}`) });
export const writeTo = (phone: string, env: Env) => void openWhatsApp(phone.replace(/\D/g, ""), "").catch(() => env.toast(tr("m.no_app")));

/** «Убрать место»: занятое сервер не отдаёт — кнопки нет, пока на нём есть товар. */
export const removePlace = (env: Env, r: PlaceRow, done: () => void) =>
  env.show((close) =>
    createElement(ConfirmDialog, {
      title: `${tr("places.remove_place")} ${r.place.code}?`,
      okLabel: tr("m.remove"),
      pin: false,
      onConfirm: async () => {
        await api.disablePlace(env.session, r.place.id);
        close();
        env.toast(tr("places.place_removed", { code: r.place.code }));
        done();
      },
      onClose: close,
    }),
  );

/** Удалить расход: из кассы — с PIN-кодом, если его требует роль или смена уже закрыта. */
export async function removeExpense(env: Env, id: string, done: () => void) {
  let v: ExpenseView;
  try {
    v = await api.expense(env.session, id);
  } catch (e) {
    return say(env, e, tr("m.load_failed"));
  }
  if (v.locked) return env.toast(v.locked);
  const { row } = v;
  const cash = row.method === "cash";
  env.show((close) =>
    createElement(ConfirmDialog, {
      anyone: !v.after_shift,
      right: RIGHT.cash_out,
      title: tr("money.delete_question"),
      text: v.after_shift ? tr("money.after_shift_text") : cash ? tr("money.delete_cash_text") : `${row.category} · ${formatMoney(row.amount)}`,
      okLabel: tr("common.delete"),
      pin: cash && (needsPin(env.me, "cash_out") || v.after_shift),
      onConfirm: async (by) => {
        await api.deleteExpense(env.session, id, cash ? by : null);
        close();
        env.toast(tr("m.deleted"));
        done();
      },
      onClose: close,
    }),
  );
}

/** Удалить поставщика — дубль без приёмок. */
export const removeSupplier = (env: Env, r: SupplierRow, done: () => void) =>
  env.show((close) =>
    createElement(ConfirmDialog, {
      title: tr("suppliers.delete_question", { supplier: r.supplier.name }),
      text: tr("suppliers.delete_text"),
      okLabel: tr("common.delete"),
      pin: false,
      onConfirm: async () => {
        await api.deleteSupplier(env.session, r.supplier.id);
        close();
        env.toast(tr("m.deleted"));
        done();
      },
      onClose: close,
    }),
  );

/** Чек из списка: загрузить и открыть «Поделиться». */
export async function shareCheck(env: Env, id: string) {
  try {
    const check = await api.receipt(env.session, id);
    env.show((close) => createElement(CheckPrint, { check, onClose: close, onPrinted: () => void api.receiptPrinted(env.session, id).catch(() => undefined) }));
  } catch (e) {
    say(env, e, tr("m.load_failed"));
  }
}
