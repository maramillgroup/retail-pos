import { useEffect, useState } from "react";

/**
 * «Назад» и «Вперёд» верхней полосы неактивны, когда идти некуда (замечание 153 к b1.6). Номер записи истории — в её
 * state: он переживает замок и смену пользователя, поэтому после них кнопки остаются как были (замечание 440).
 */
type NavState = { retailNav?: number } | null;

const posOf = (): number | undefined => (window.history.state as NavState)?.retailNav;

/** Адрес на экране: у соседних записей он может совпасть, тогда браузер не сообщает о переходе. */
let shown = "";

/** Последняя запись истории: `history.length` не годится — он ограничен 50 и не растёт после «Назад». */
let last = 0;

/** Заменить текущий экран, не добавляя запись в историю: номер записи прежний. */
export function replaceHash(hash: string) {
  const old = window.location.href;
  window.history.replaceState(window.history.state, "", hash);
  if (window.location.href !== old) window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL: old, newURL: window.location.href }));
}

/** Уточнить адрес открытого экрана — без перехода и без новой записи. */
export function setHashQuietly(hash: string) {
  window.history.replaceState(window.history.state, "", hash);
  shown = window.location.hash;
}

/**
 * Замок и смена пользователя: адрес очищается — новый сотрудник начинает со своего первого экрана, а прежний экран
 * остаётся в истории, «Назад» ведёт на него (замечание 440).
 */
export function leaveScreen() {
  const pos = posOf();
  if (pos === undefined || ["", "#/home"].includes(window.location.hash)) {
    window.history.replaceState(window.history.state, "", window.location.pathname);
    return;
  }
  last = pos + 1;
  window.history.pushState({ retailNav: last }, "", window.location.pathname);
}

export function useNavButtons(): { canBack: boolean; canForward: boolean } {
  const [nav, setNav] = useState({ pos: 0, last: 0 });
  useEffect(() => {
    // Записи без номера — программу только что открыли.
    if (posOf() === undefined) last = 0;
    let pos = posOf() ?? 0;
    const mark = () => window.history.replaceState({ ...((window.history.state as object | null) ?? {}), retailNav: pos }, "");
    mark();
    last = Math.max(last, pos);
    shown = window.location.hash;
    setNav({ pos, last });
    // Соседняя запись с тем же адресом — тот же экран: идём дальше в ту же сторону.
    const onPop = () => {
      const to = posOf();
      if (window.location.hash !== shown || to === undefined || to === pos) return;
      const step = to < pos ? -1 : 1;
      pos = to;
      setNav({ pos, last });
      if (step < 0 ? pos > 0 : pos < last) window.history.go(step);
    };
    const on = () => {
      shown = window.location.hash;
      const known = posOf();
      if (known !== undefined) pos = known;
      else {
        // Новая запись: записи впереди браузер убрал.
        pos += 1;
        last = pos;
        mark();
      }
      last = Math.max(last, pos);
      setNav({ pos, last });
    };
    window.addEventListener("popstate", onPop);
    window.addEventListener("hashchange", on);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("hashchange", on);
    };
  }, []);
  return { canBack: nav.pos > 0, canForward: nav.pos < nav.last };
}
