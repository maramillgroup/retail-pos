import { useEffect, useState } from "react";
import { formatPhone } from "@retail/ui-kit";
import { api, type CompanyView, type ReceiptSettings } from "../../api/client";
import { tr } from "../../i18n";
import { DAYS } from "../settings/days";

/** Вид чека магазина для печати и образца: текст внизу, размер текста, логотип — картинкой (замечание 376). */
export interface ReceiptLook {
  settings: ReceiptSettings;
  /** Организация, адрес, часы работы и контакты — строками под названием магазина. */
  head: string[];
  logo: string | null;
  size: "s" | "m" | "l";
}

const SIZES = ["s", "m", "l"] as const;
export const sizeOf = (v: string): "s" | "m" | "l" => (SIZES as readonly string[]).includes(v) ? (v as "s" | "m" | "l") : "m";

/**
 * Шапка чека под названием магазина (замечание 559): организация и БИН / ИИН, адрес, часы работы, контакты — всё, что
 * заполнено в «Настройки › Компания».
 */
export function receiptHead(c: CompanyView): string[] {
  const h = c.work_hours;
  const off = DAYS.filter(([k]) => h?.days_off.includes(k)).map(([, t]) => t.toLowerCase());
  const address = c.address?.trim();
  return [
    [c.legal_name, c.tax_id && tr("print.tax_id", { taxId: c.tax_id })].filter(Boolean).join(", "),
    address ? [c.city, address].filter(Boolean).join(", ") : "",
    h ? [`${h.from}–${h.to}`, off.length ? tr("settings.days_off_list", { days: off.join(", ") }) : ""].filter(Boolean).join(", ") : "",
    c.phone ? `${tr("pos.phone_short")} ${formatPhone(c.phone)}` : "",
    c.whatsapp ? `WhatsApp ${formatPhone(c.whatsapp)}` : "",
    c.instagram ? `Instagram ${c.instagram}` : "",
  ].filter(Boolean);
}

/** `null` — ещё загружается: печать ждёт, иначе чек выйдет без адреса и логотипа. */
export function useReceiptLook(session: string): [ReceiptLook | null, (r: ReceiptSettings) => void] {
  const [settings, setSettings] = useState<ReceiptSettings | null>(null);
  const [head, setHead] = useState<string[] | null>(null);
  // `undefined` — картинка логотипа загружается.
  const [logo, setLogo] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void api
      .receiptSettings(session)
      .then((r) => live && setSettings(r))
      .catch(() => live && setSettings({ footer: "", text_size: "m", logo_file_id: null, return_copy: true }));
    void api
      .company(session)
      .then((c) => live && setHead(receiptHead(c)))
      .catch(() => live && setHead([]));
    return () => {
      live = false;
    };
  }, [session]);
  const logoId = settings?.logo_file_id ?? null;
  const loaded = settings !== null;
  useEffect(() => {
    if (!loaded) return;
    if (!logoId) return setLogo(null);
    let live = true;
    void api
      .fileUrl(session, logoId)
      .then((u) => live && setLogo(u))
      .catch(() => live && setLogo(null));
    return () => {
      live = false;
    };
  }, [session, logoId, loaded]);
  return [settings && head && logo !== undefined ? { settings, head, logo, size: sizeOf(settings.text_size) } : null, setSettings];
}
