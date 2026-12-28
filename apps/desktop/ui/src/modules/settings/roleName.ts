import type { RoleSummary } from "../../api/client";
import { tr } from "../../i18n";

/** Название без лишних пробелов — так его и хранит сервер. */
export const cleanRoleName = (v: string) => v.trim().replace(/\s+/g, " ");

/** Названия ролей не повторяются (ADR-0114): ошибка — у поля, до PIN-кода. `role` — переименуемая роль. */
export function roleNameError(v: string, roles: Pick<RoleSummary, "role_id" | "name" | "code">[], role?: string): string | null {
  const name = cleanRoleName(v);
  if (!name) return tr("settings.enter_role_name");
  const key = name.toLowerCase();
  // Так называется только роль владельца — на обоих языках, даже если он назвал её иначе.
  if (tr("settings.role_owner_names").split(", ").includes(key) && roles.find((r) => r.role_id === role)?.code !== "owner") return tr("settings.role_name_of_owner", { name });
  const twin = roles.find((r) => r.role_id !== role && cleanRoleName(r.name).toLowerCase() === key);
  return twin ? tr("settings.role_exists", { twin: twin.name }) : null;
}
