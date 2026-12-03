import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Banner, Button, DataTable, Dialog, EmptyState, ErrorBanner, Skeleton, TextField, Toast, type Column } from "@retail/ui-kit";
import { api, RequestError, type RoleSummary } from "../../api/client";

/**
 * Настройки › Роли и права (ТЗ 9.9): роли магазина и переименование, в том числе встроенных;
 * права роли при переименовании не меняются. Редактор прав — веха В8.
 */
export function RolesPage({ session, onLock }: { session: string; onLock: (reason: string | null) => void }) {
  const [roles, setRoles] = useState<RoleSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<RoleSummary | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setRoles(await api.roles(session));
    } catch (e) {
      if (e instanceof RequestError && e.status === 401) onLock(null);
      else setError(e instanceof RequestError ? e.message : "Не удалось загрузить роли");
    }
  }, [session, onLock]);

  useEffect(() => {
    void load();
  }, [load]);

  const closeEdit = useCallback(() => setEditing(null), []);
  const clearToast = useCallback(() => setToast(null), []);

  const columns: Column<RoleSummary>[] = [
    { key: "name", title: "Роль", sortValue: (r) => r.name, render: (r) => r.name },
    { key: "permissions", title: "Прав включено", align: "right", sortValue: (r) => r.permissions, render: (r) => r.permissions },
    {
      key: "actions",
      title: "",
      align: "right",
      render: (r) => (
        <Button variant="ghost" onClick={() => setEditing(r)} aria-label={`Переименовать роль «${r.name}»`}>
          Переименовать
        </Button>
      ),
    },
  ];

  return (
    <section className="page">
      <div className="tabs" role="tablist" aria-label="Настройки">
        <span className="tabs__tab" role="tab" aria-selected="true">
          Роли и права
        </span>
      </div>
      <p className="page__lead">Роли сотрудников и их права. Права определяют, какие разделы и кнопки видит сотрудник.</p>
      {error ? (
        <ErrorBanner message={error} onRetry={() => void load()} />
      ) : roles === null ? (
        <div className="uk-card skeleton-rows" aria-busy="true">
          <Skeleton />
          <Skeleton />
          <Skeleton />
        </div>
      ) : roles.length === 0 ? (
        <div className="uk-card">
          <EmptyState text="Ролей пока нет" />
        </div>
      ) : (
        <div className="uk-card">
          <DataTable caption="Роли магазина" columns={columns} rows={roles} rowKey={(r) => r.role_id} />
        </div>
      )}
      {editing && (
        <Dialog title="Переименовать роль" onClose={closeEdit}>
          <RenameForm
            session={session}
            role={editing}
            onCancel={closeEdit}
            onDone={(name) => {
              setEditing(null);
              setToast(`Роль переименована: «${name}»`);
              void load();
            }}
            onLock={onLock}
          />
        </Dialog>
      )}
      {toast && <Toast message={toast} onDone={clearToast} />}
    </section>
  );
}

function RenameForm({
  session,
  role,
  onCancel,
  onDone,
  onLock,
}: {
  session: string;
  role: RoleSummary;
  onCancel: () => void;
  onDone: (name: string) => void;
  onLock: (reason: string | null) => void;
}) {
  const [name, setName] = useState(role.name);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const value = name.trim();
    if (!value) {
      setError("Введите название роли");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.renameRole(session, role.role_id, value);
      onDone(value);
    } catch (err) {
      if (err instanceof RequestError && err.status === 401) onLock(null);
      else setError(err instanceof RequestError ? err.message : "Не удалось сохранить");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="pin-form" onSubmit={(e) => void submit(e)}>
      <TextField label="Название роли" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} autoFocus />
      <span className="uk-field__hint">Права роли не меняются. Сотрудники увидят новое название при входе.</span>
      {error && <Banner kind="error">{error}</Banner>}
      <div className="uk-dialog__actions">
        <Button onClick={onCancel}>Отменить</Button>
        <Button type="submit" variant="primary" disabled={busy}>
          Сохранить
        </Button>
      </div>
    </form>
  );
}
