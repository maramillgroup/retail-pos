import { api, API_BASE } from "../api/client";
import { prefs } from "./prefs";

/** Страница программы для телефона: её отдаёт сервер учёта, а не этот компьютер (ADR-0111). */
export async function phonePageLink(): Promise<string> {
  const { path } = await api.phoneLink(prefs.deviceToken() ?? "");
  return new URL(path, API_BASE || window.location.href).href;
}
