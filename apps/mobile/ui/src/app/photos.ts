import { createContext } from "react";
import { prefs } from "@desktop/app/prefs";

/** Списки, где перед названием товара стоит фото: черновик и проведённый документ одного вида — один список. */
export type PhotoList = "products" | "receipts" | "writeoffs" | "revaluations" | "place" | "check" | "till";

const KEY = "m.photos";
const saved = () => prefs.listState<Record<PhotoList, boolean>>(KEY) ?? {};

/** Показывать ли фото в строках этого списка. */
export const PhotosShown = createContext(true);

export const photosOn = (list: PhotoList) => saved()[list] !== false;
export const setPhotos = (list: PhotoList, on: boolean) => prefs.saveListState(KEY, { ...saved(), [list]: on });

/** «Фото товара» — у каждого списка своё, лично для сотрудника (ADR-0097): в «Виде списков», у кассы — в её «Смене». */
export const usePhotos = (list: PhotoList | undefined): boolean => !list || photosOn(list);
