import { createContext, useState } from "react";
import { prefs } from "@desktop/app/prefs";
import { tr } from "../i18n";
import type { ActionItem } from "../ui/parts";

/** Списки, где перед названием товара стоит фото: черновик и проведённый документ одного вида — один список. */
export type PhotoList = "products" | "receipts" | "writeoffs" | "revaluations" | "place" | "check" | "till";

const KEY = "m.photos";
const saved = () => prefs.listState<Record<PhotoList, boolean>>(KEY) ?? {};

/** Показывать ли фото в строках этого списка. */
export const PhotosShown = createContext(true);

export const photosOn = (list: PhotoList) => saved()[list] !== false;
export const setPhotos = (list: PhotoList, on: boolean) => prefs.saveListState(KEY, { ...saved(), [list]: on });

/** «Фото товара» — у каждого списка своё, лично для сотрудника (ADR-0097): в «Виде списков», у кассы — в её «⋯». */
export function usePhotos(list: PhotoList | undefined): [boolean, ActionItem[]] {
  const [, redraw] = useState(0);
  if (!list) return [true, []];
  const on = photosOn(list);
  const run = () => {
    setPhotos(list, !on);
    redraw((n) => n + 1);
  };
  return [on, [{ key: "photos", label: tr(on ? "m.photos_hide" : "m.photos_show"), icon: "photo", run }]];
}
