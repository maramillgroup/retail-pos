import { useEffect, useRef, useState } from "react";
import { logoData, setAppIcon, setWindowTitle } from "@retail/ui-kit";
import { api, type Me } from "../api/client";
import { tr } from "../i18n";
import { prefs } from "./prefs";

/**
 * Название и логотип магазина на этом компьютере (ADR-0089): строка заголовка окна, вход и меню магазина. Копия хранится
 * на компьютере — по ней же рисуется запуск программы (public/boot.js), в том числе без связи, и ставится значок
 * программы. Возвращает картинку.
 */
export function useBrand(device: string | null, session: string | null, me: Me | null): string | null {
  const [logo, setLogo] = useState(() => prefs.storeLogo()?.data ?? null);
  const name = me?.store_name;
  const id = me?.store_logo ?? null;
  const look = me?.store_look;
  const icon = useRef(Promise.resolve());
  useEffect(() => {
    if (device && name) prefs.saveStoreName(name);
    const title = (device && prefs.storeName()) || null;
    document.title = title ?? tr("app.name");
    void setWindowTitle(title);
    if (!device) setLogo(null);
  }, [device, name]);
  useEffect(() => {
    if (device && look) prefs.saveStoreLook(look);
  }, [device, look]);
  useEffect(() => {
    if (!session || !name) return;
    if (!id) {
      prefs.saveStoreLogo(null);
      setLogo(null);
      return;
    }
    const kept = prefs.storeLogo();
    if (kept?.id === id && kept.large) return;
    let live = true;
    void (async () => {
      const url = await api.fileUrl(session, id);
      try {
        const data = await logoData(url);
        if (!live) return;
        prefs.saveStoreLogo({ id, data });
        setLogo(data);
      } finally {
        URL.revokeObjectURL(url);
      }
      // Снимок ещё не дошёл с другого компьютера — прежний логотип остаётся до следующего входа.
    })().catch(() => undefined);
    return () => {
      live = false;
    };
  }, [session, name, id]);
  // Значок программы — тот же логотип. Пока не вошли, магазин ещё не ответил: значок не трогается.
  useEffect(() => {
    const kept = prefs.storeLogo();
    const want = !device ? "" : !name ? null : !id ? "" : kept?.id === id ? id : null;
    if (want === null) return;
    // По очереди: значок рисуется дольше, чем снимается, и прежний логотип не должен встать поверх снятого.
    icon.current = icon.current.then(async () => {
      if (want !== prefs.appIcon() && (await setAppIcon(want && kept ? kept.data : null))) prefs.saveAppIcon(want);
    });
  }, [device, name, id, logo]);
  return logo;
}
