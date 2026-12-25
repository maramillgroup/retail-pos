import { useCallback, useEffect, useState } from "react";
import {
  Banner,
  Button,
  Checkbox,
  ConfirmDialog,
  DataTable,
  EmptyState,
  formatDateTime,
  localDay,
  PanelRow,
  PickList,
  saveFile,
  SettingsCard,
  SettingsFoot,
  SettingsNote,
  SettingsRow,
  SidePanel,
  Skeleton,
  todayIso,
  type ConfirmBy,
} from "@retail/ui-kit";
import { api, isLocalServer, type BackupBlocker, type BackupList, type BackupView, type Confirmation, type LocalStatus, type NotifySettings } from "../../api/client";
import { useLink } from "../../api/link";
import { NOTIFY_SETTINGS_HASH } from "../notify/notify";
import { tr } from "../../i18n";

const KINDS: Record<string, string> = {
  nightly: tr("settings.copy_nightly"),
  manual: tr("settings.copy_manual"),
  uploaded: tr("settings.copy_uploaded"),
  before_restore: tr("settings.copy_before_restore"),
};
const BLOCKS: Record<string, string> = {
  shift: tr("settings.block_shift"),
  unsent: tr("settings.block_unsent"),
  silent: tr("settings.block_silent"),
};
const OFFLINE_AFTER = [30, 60, 180];

const confirmation = (by: ConfirmBy): Confirmation => (by.by === "pin" ? { by: "pin", pin: by.pin, user_id: by.user_id } : { by: "badge", code: by.code });
const message = (e: unknown) => (e instanceof Error ? e.message : tr("settings.copies_failed"));
const copyName = (b: BackupView) => `${formatDateTime(b.data_at)} · ${KINDS[b.kind] ?? b.kind}`;

function sizeText(bytes: number): string {
  const mb = bytes / 1_048_576;
  if (mb < 1) return tr("settings.size_kb", { n: Math.max(1, Math.round(bytes / 1024)) });
  return tr("settings.size_mb", { n: mb < 10 ? mb.toFixed(1).replace(".", ",") : Math.round(mb) });
}

/** «Состояние связи» (макет SetSync): сервер, что не отправлено, когда предупреждать о пропавшей связи. */
export function LinkCards({ session }: { session: string }) {
  const link = useLink();
  const [st, setSt] = useState<LocalStatus | null>(null);
  const [notify, setNotify] = useState<NotifySettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!isLocalServer()) return;
    let live = true;
    const tick = () => void api.localStatus().then((s) => live && setSt(s), () => undefined);
    tick();
    const t = window.setInterval(tick, 5_000);
    return () => {
      live = false;
      window.clearInterval(t);
    };
  }, []);
  useEffect(() => {
    api.notifySettings(session).then(setNotify, () => undefined);
  }, [session]);
  const event = notify?.events.find((e) => e.code === "system.offline");
  const minutes = event?.threshold ?? 60;
  const choose = async (v: string) => {
    if (!notify || !event) return;
    const { code, freq, in_app, till, desktop, telegram } = event;
    const { digest, mine } = notify;
    setError(null);
    try {
      setNotify(
        await api.saveNotifySettings(session, {
          role_id: notify.role_id,
          events: [{ code, freq, in_app, till, desktop, telegram, threshold: Number(v) }],
          digest,
          mine: { desktop: mine.desktop, quiet_from: mine.quiet_from, quiet_to: mine.quiet_to },
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("common.save_failed"));
    }
  };
  const period = (m: number) => (m % 60 === 0 ? tr("settings.longer_hours", { n: m / 60 }) : tr("settings.longer_minutes", { n: m }));
  const lastOk = st?.last_ok_at ?? link.lastOk?.toISOString() ?? null;
  return (
    <>
      <SettingsCard title={tr("settings.link_state")}>
        <SettingsRow label={tr("settings.program_server")} hint={lastOk ? tr("settings.last_link", { at: formatDateTime(lastOk) }) : undefined}>
          <strong>{link.offline ? tr("settings.no_link") : tr("settings.link_ok")}</strong>
        </SettingsRow>
        {st && (
          <SettingsRow label={tr("settings.unsent")} hint={st.pending > 0 ? tr("settings.unsent_hint") : undefined}>
            <strong>{st.pending > 0 ? tr("settings.unsent_count", { n: st.pending }) : tr("settings.all_sent")}</strong>
          </SettingsRow>
        )}
      </SettingsCard>
      <SettingsCard title={tr("settings.offline_work")}>
        <SettingsNote>{tr("settings.offline_work_text")}</SettingsNote>
        <SettingsNote>{tr("settings.offline_not_available")}</SettingsNote>
        {event && (
          <SettingsRow label={tr("settings.warn_offline")} error={error} hint={tr("settings.warn_offline_hint")}>
            <PickList
              label={tr("settings.warn_offline")}
              value={String(minutes)}
              disabled={!notify?.can_manage}
              options={[...new Set([...OFFLINE_AFTER, minutes])].sort((a, b) => a - b).map((m): [string, string] => [String(m), period(m)])}
              onChange={(v) => void choose(v)}
            />
          </SettingsRow>
        )}
        <SettingsRow label={tr("settings.tell_owner")}>
          <a className="uk-btn uk-btn--text" href={NOTIFY_SETTINGS_HASH}>
            {tr("settings.set_in_notify")}
          </a>
        </SettingsRow>
      </SettingsCard>
    </>
  );
}

/**
 * «Резервные копии» и «Выгрузка данных» (макет SetSync; ТЗ 9.9; ADR-0068). Копии лежат на сервере; скачивание,
 * восстановление и выгрузка — по праву «Восстановление из копии», с бейджем или PIN-кодом.
 */
export function BackupCards({ session, canRestore, onRestored }: { session: string; canRestore: boolean; onRestored: () => void }) {
  const [list, setList] = useState<BackupList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<BackupView | "export" | null>(null);
  const [restoring, setRestoring] = useState(false);
  const load = useCallback(() => {
    setError(null);
    api.backups(session).then(setList, (e: unknown) => setError(message(e)));
  }, [session]);
  useEffect(load, [load]);
  const keep = async (name: string, bytes: Uint8Array, mime: string) => {
    setAsk(null);
    if (await saveFile(name, bytes, mime)) setNote(tr("settings.file_saved", { name }));
  };
  const create = async () => {
    setBusy(true);
    setNote(null);
    setError(null);
    try {
      const made = await api.createBackup(session);
      setList((l) => l && { ...l, items: [made, ...l.items] });
      setAsk(made);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <SettingsCard title={tr("settings.backups")} wide>
        <SettingsNote>{tr("settings.backups_text", { days: list?.keep_days ?? 30 })}</SettingsNote>
        {error && (
          <Banner kind="error" action={list ? undefined : <Button onClick={load}>{tr("kit.retry")}</Button>}>
            {error}
          </Banner>
        )}
        {!list ? (
          !error && <Skeleton />
        ) : list.items.length === 0 ? (
          <EmptyState text={tr("settings.no_copies")} />
        ) : (
          <DataTable
            caption={tr("settings.backups")}
            rows={list.items}
            rowKey={(b) => b.id}
            columns={[
              { key: "copy", title: tr("settings.copy"), flex: true, plain: true, render: copyName },
              { key: "size", title: tr("settings.copy_size"), align: "right", width: 120, render: (b) => sizeText(b.size_bytes) },
              ...(canRestore
                ? [
                    {
                      key: "get",
                      title: tr("settings.copy_file"),
                      width: 140,
                      render: (b: BackupView) => (
                        <Button variant="text" onClick={() => setAsk(b)}>
                          {tr("settings.download")}
                        </Button>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        )}
        {canRestore && (
          <SettingsFoot>
            {note && <span aria-live="polite">{note}</span>}
            <Button variant="secondary" disabled={!list || busy} onClick={() => setRestoring(true)}>
              {tr("settings.restore_from_copy")}
            </Button>
            <Button variant="primary" disabled={!list || busy} onClick={() => void create()}>
              {busy ? tr("settings.making_copy") : tr("settings.download_copy_now")}
            </Button>
          </SettingsFoot>
        )}
      </SettingsCard>
      {canRestore && (
        <SettingsCard title={tr("settings.export_data")} wide>
          <SettingsNote>{tr("settings.export_text")}</SettingsNote>
          <SettingsFoot>
            <Button variant="secondary" onClick={() => setAsk("export")}>
              {tr("settings.export_all")}
            </Button>
          </SettingsFoot>
        </SettingsCard>
      )}
      {ask && (
        <ConfirmDialog
          variant="pin"
          title={ask === "export" ? tr("settings.export_all") : tr("settings.download_copy")}
          text={ask === "export" ? tr("settings.export_private") : `${copyName(ask)}. ${tr("settings.copy_private")}`}
          okLabel={ask === "export" ? tr("settings.export") : tr("settings.download")}
          danger={false}
          onConfirm={async (by) => {
            if (ask === "export") await keep(tr("settings.export_file", { day: todayIso() }), await api.exportAll(session, confirmation(by)), "application/zip");
            else await keep(tr("settings.copy_file_name", { day: localDay(ask.data_at) }), await api.downloadBackup(session, ask.id, confirmation(by)), "application/octet-stream");
          }}
          onClose={() => setAsk(null)}
        />
      )}
      {restoring && list && <RestorePanel session={session} copies={list.items} onUploaded={(b) => setList({ ...list, items: [b, ...list.items] })} onRestored={onRestored} onClose={() => setRestoring(false)} />}
    </>
  );
}

/** «Восстановить из копии»: копия из списка или из файла, что мешает, подтверждение владельца. */
function RestorePanel({ session, copies, onUploaded, onRestored, onClose }: { session: string; copies: BackupView[]; onUploaded: (b: BackupView) => void; onRestored: () => void; onClose: () => void }) {
  const [id, setId] = useState(copies[0]?.id ?? "");
  const [blockers, setBlockers] = useState<BackupBlocker[] | null>(null);
  const [skip, setSkip] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ask, setAsk] = useState(false);
  const check = useCallback(() => {
    setError(null);
    api.restoreReady(session).then(setBlockers, (e: unknown) => setError(message(e)));
  }, [session]);
  useEffect(() => {
    check();
    // Смену закрыли, данные ушли — причина исчезает сама.
    const t = window.setInterval(check, 10_000);
    return () => window.clearInterval(t);
  }, [check]);
  const upload = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    setError(null);
    try {
      const b = await api.uploadBackup(session, f);
      onUploaded(b);
      setId(b.id);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  const silent = blockers?.some((b) => b.reason === "silent") ?? false;
  const free = blockers !== null && blockers.every((b) => b.reason === "silent" && skip);
  const copy = copies.find((b) => b.id === id);
  return (
    <SidePanel
      title={tr("settings.restore_from_copy")}
      onClose={onClose}
      error={error}
      footer={
        <Button variant="danger" size="lg" disabled={busy || !copy || !free} onClick={() => setAsk(true)}>
          {tr("settings.restore")}
        </Button>
      }
    >
      <SettingsNote>{tr("settings.restore_text")}</SettingsNote>
      <PanelRow label={tr("settings.copy")}>
        {(rowId) => <PickList id={rowId} label={tr("settings.copy")} value={id} options={copies.map((b): [string, string] => [b.id, `${copyName(b)} · ${sizeText(b.size_bytes)}`])} onChange={setId} />}
      </PanelRow>
      <PanelRow label={tr("settings.from_file")} hint={tr("settings.from_file_hint")}>
        {(rowId) => (
          <label className="uk-btn uk-btn--secondary" data-no-dirty>
            {busy ? tr("settings.uploading") : tr("settings.choose_file")}
            <input
              id={rowId}
              type="file"
              className="uk-visually-hidden"
              disabled={busy}
              onChange={(e) => {
                void upload(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </label>
        )}
      </PanelRow>
      {blockers && blockers.length > 0 && (
        <Banner kind="warn">
          {tr("settings.restore_blocked")}
          {blockers.map((b) => (
            <div key={`${b.computer}-${b.reason}`}>
              {b.computer}: {BLOCKS[b.reason] ?? b.reason}
            </div>
          ))}
        </Banner>
      )}
      {silent && (
        <SettingsRow label={tr("settings.skip_silent")} htmlFor="restore-skip" hint={tr("settings.skip_silent_hint")}>
          <Checkbox id="restore-skip" label={tr("settings.skip_silent")} checked={skip} onChange={() => setSkip(!skip)} />
        </SettingsRow>
      )}
      {ask && copy && (
        <ConfirmDialog
          variant="pin"
          title={tr("settings.restore_question")}
          text={tr("settings.restore_question_text", { at: formatDateTime(copy.data_at) })}
          okLabel={tr("settings.restore")}
          onConfirm={async (by) => {
            await api.restoreBackup(session, copy.id, { confirmation: confirmation(by), skip_silent: skip });
            onRestored();
          }}
          onClose={() => setAsk(false)}
        />
      )}
    </SidePanel>
  );
}
