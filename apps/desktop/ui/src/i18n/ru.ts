/**
 * Строки интерфейса — русский (ТЗ §8.7; ADR-0037 п. 5, ADR-0039 п. 4). Ключи — по модулям; перенос строк экранов сюда —
 * по разделам (замечание 224). Касса — «Касса», не «РМК» (решение владельца 20.12.2026).
 */
export const ru = {
  "pos.name": "Касса",
  "pos.menu": "КАССА",
  "pos.title.sale": "Касса",
  "pos.title.return": "Касса · Возврат",
  "pos.permissions": "Касса",
  "pos.price.live": "Новая цена сразу действует в кассе.",
} as const;

export type StringKey = keyof typeof ru;
