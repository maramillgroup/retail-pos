import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ConfirmPeopleContext, type ConfirmPeople } from "@retail/ui-kit";
import { api } from "../api/client";

/**
 * Сотрудники для окон, где подтвердить может любой с правом (замечание 470), и что им разрешено: окно показывает только
 * тех, кто может (замечание 617). Не загрузился — остаются бейдж любого сотрудника и PIN-код вошедшего; до загрузки в
 * списке один вошедший.
 */
export function ConfirmStaff({ session, me, name, role, children }: { session: string; me: string; name: string; role: string; children: ReactNode }) {
  const [loaded, setLoaded] = useState<ConfirmPeople["people"] | null>(null);
  const refresh = useCallback(() => {
    api
      .confirmers(session)
      .then((r) => setLoaded(r.map((u) => ({ id: u.user_id, label: `${u.display_name} — ${u.role_name}`, rights: u.is_owner ? [...u.rights, "owner"] : u.rights, name: u.display_name, discount_max: u.discount_max_bp ?? null, return_max: u.return_max ?? null }))))
      .catch(() => undefined);
  }, [session]);
  useEffect(() => refresh(), [refresh]);
  const value = useMemo(
    () => ({ people: loaded ?? [{ id: me, label: `${name} — ${role}`, name }], loading: loaded === null, me, refresh }),
    [loaded, me, name, role, refresh],
  );
  return <ConfirmPeopleContext.Provider value={value}>{children}</ConfirmPeopleContext.Provider>;
}
