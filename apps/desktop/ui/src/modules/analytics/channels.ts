import { tr } from "../../i18n";
import { CHANNELS as ORDER_CHANNELS } from "../sales/orders/model";

/** Каналы продаж (ТЗ §6.6, `pos_checks.channel`). */
export const CHANNELS: [string, string][] = [
  ["store", tr("analytics.channel_store")],
  ...ORDER_CHANNELS,
  ["site", tr("analytics.channel_site")],
];
