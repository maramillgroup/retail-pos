import { tr } from "../../i18n";

/** Каналы продаж (ТЗ §6.6, `pos_checks.channel`). */
export const CHANNELS: [string, string][] = [
  ["store", tr("analytics.channel_store")],
  ["site", tr("analytics.channel_site")],
  ["instagram", "Instagram"],
  ["whatsapp", "WhatsApp"],
];
