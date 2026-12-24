import { useEffect, useState } from "react";
import { api, type ReceiptSettings } from "../../api/client";

/** Вид чека магазина для печати и образца: текст внизу, размер текста, логотип — картинкой (замечание 376). */
export interface ReceiptLook {
  settings: ReceiptSettings;
  logo: string | null;
  size: "s" | "m" | "l";
}

const SIZES = ["s", "m", "l"] as const;
export const sizeOf = (v: string): "s" | "m" | "l" => (SIZES as readonly string[]).includes(v) ? (v as "s" | "m" | "l") : "m";

export function useReceiptLook(session: string): [ReceiptLook | null, (r: ReceiptSettings) => void] {
  const [settings, setSettings] = useState<ReceiptSettings | null>(null);
  const [logo, setLogo] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void api
      .receiptSettings(session)
      .then((r) => live && setSettings(r))
      .catch(() => live && setSettings({ footer: "", text_size: "m", logo_file_id: null, return_copy: true }));
    return () => {
      live = false;
    };
  }, [session]);
  const logoId = settings?.logo_file_id ?? null;
  useEffect(() => {
    if (!logoId) return setLogo(null);
    let live = true;
    void api
      .fileUrl(session, logoId)
      .then((u) => live && setLogo(u))
      .catch(() => live && setLogo(null));
    return () => {
      live = false;
    };
  }, [session, logoId]);
  return [settings && { settings, logo, size: sizeOf(settings.text_size) }, setSettings];
}
