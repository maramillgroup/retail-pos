import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ConfirmPeopleContext } from "@retail/ui-kit";
import { api } from "../api/client";
import { prefs } from "./prefs";

/**
 * Сотрудники для окон, где подтвердить может любой с правом (замечание 470): тот же список, что на экране входа.
 * Не загрузился — остаются бейдж любого сотрудника и PIN-код вошедшего; до загрузки в списке один вошедший.
 */
export function ConfirmStaff({ me, name, role, children }: { me: string; name: string; role: string; children: ReactNode }) {
  const [loaded, setLoaded] = useState<{ id: string; label: string }[] | null>(null);
  const refresh = useCallback(() => {
    api
      .lockScreenUsers(prefs.deviceToken() ?? "")
      .then((r) => setLoaded(r.map((u) => ({ id: u.user_id, label: `${u.display_name} — ${u.role_name}` }))))
      .catch(() => undefined);
  }, []);
  useEffect(() => refresh(), [refresh]);
  const value = useMemo(
    () => ({ people: loaded ?? [{ id: me, label: `${name} — ${role}` }], loading: loaded === null, me, refresh }),
    [loaded, me, name, role, refresh],
  );
  return <ConfirmPeopleContext.Provider value={value}>{children}</ConfirmPeopleContext.Provider>;
}
