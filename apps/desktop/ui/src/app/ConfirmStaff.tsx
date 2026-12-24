import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ConfirmPeopleContext } from "@retail/ui-kit";
import { api } from "../api/client";
import { prefs } from "./prefs";

/**
 * Сотрудники для окон, где подтвердить может любой с правом (замечание 470): тот же список, что на экране входа.
 * Не загрузился — остаются бейдж любого сотрудника и PIN-код вошедшего.
 */
export function ConfirmStaff({ me, children }: { me: string; children: ReactNode }) {
  const [people, setPeople] = useState<{ id: string; label: string }[]>([]);
  const refresh = useCallback(() => {
    api
      .lockScreenUsers(prefs.deviceToken() ?? "")
      .then((r) => setPeople(r.map((u) => ({ id: u.user_id, label: `${u.display_name} — ${u.role_name}` }))))
      .catch(() => undefined);
  }, []);
  useEffect(() => refresh(), [refresh]);
  const value = useMemo(() => ({ people, me, refresh }), [people, me, refresh]);
  return <ConfirmPeopleContext.Provider value={value}>{children}</ConfirmPeopleContext.Provider>;
}
