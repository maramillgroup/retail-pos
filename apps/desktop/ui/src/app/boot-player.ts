import { useEffect, useRef } from "react";
import type { StoreLook } from "../api/client";

/** Проигрыватель запуска — public/boot.js: тот же, что рисует его до загрузки программы. */
interface BootPlayer {
  play: (box: HTMLElement, what: StoreLook & { name: string; logo: string | null; wait?: string }) => void;
}
const player = () => (window as unknown as { retailBoot?: BootPlayer }).retailBoot;

/** Показать запуск в элементе; `again` — новое число проигрывает его ещё раз. */
export function useBootPlay(name: string, logo: string | null, animation: string, font: string, again = 0) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (box.current) player()?.play(box.current, { name: name.trim() || "?", logo, animation, font });
  }, [name, logo, animation, font, again]);
  return box;
}
