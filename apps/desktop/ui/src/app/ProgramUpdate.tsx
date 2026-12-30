import { useCallback, useEffect, useState } from "react";
import { UpdateButton, checkUpdate, downloadUpdate, hasUnsaved, installUpdate, lang, openUpdatePage, updateState, type AppUpdate } from "@retail/ui-kit";
import { API_BASE, api } from "../api/client";
import { useReconnect } from "../api/link";
import { tr } from "../i18n";
import { journal } from "./journal";
import { detectPlatform } from "./prefs";

const HOUR = 3_600_000;

/**
 * Обновление программы в верхней полосе (ADR-0105). Новую версию предлагает сервер учёта: спрашиваем при входе, при
 * возврате связи и раз в час. Ставится только по нажатию и только при закрытой смене этого компьютера.
 */
export function ProgramUpdate({ session, offline }: { session: string; offline: boolean }) {
  const [update, setUpdate] = useState<AppUpdate | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [shift, setShift] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  const check = useCallback(() => {
    // Без связи и при её имитации к серверу не обращаемся: показываем то, что уже известно.
    void (offline ? updateState() : checkUpdate(`${API_BASE}/api/v1/core/desktop-release`)).then(setUpdate);
  }, [offline]);
  useEffect(() => {
    check();
    const t = window.setInterval(check, HOUR);
    return () => window.clearInterval(t);
  }, [check]);
  useReconnect(check);

  const loading = update !== null && update.percent !== null;
  useEffect(() => {
    if (!loading) return;
    const t = window.setInterval(() => void updateState().then(setUpdate), 500);
    return () => window.clearInterval(t);
  }, [loading]);

  const readShift = useCallback(
    () =>
      api.posState(session).then(
        (s) => {
          setShift(s.shift !== null);
          return s.shift !== null;
        },
        () => null,
      ),
    [session],
  );
  useEffect(() => {
    if (open) void readShift();
  }, [open, readShift]);

  if (!update) return null;

  const download = async () => {
    setError(null);
    setUpdate({ ...update, percent: 0 });
    try {
      await downloadUpdate();
    } catch (e) {
      journal("update", `download ${update.version}: ${String(e)}`);
      setError(tr("app.update_not_loaded"));
    }
    setUpdate(await updateState());
  };
  const install = async () => {
    setError(null);
    if (hasUnsaved()) return setError(tr("app.update_unsaved"));
    setBusy(true);
    // Смену могли открыть, пока окно обновления было на экране.
    const opened = await readShift();
    if (opened !== false) {
      setBusy(false);
      if (opened === null) setError(tr("app.update_shift_unknown"));
      return;
    }
    try {
      await installUpdate();
    } catch (e) {
      journal("update", `install ${update.version}: ${String(e)}`);
      // На Windows сервер программы уже перезапущен по новому адресу — окно загружается заново.
      if (detectPlatform(navigator.userAgent) === "windows") return window.location.reload();
      setUpdate(await updateState());
      setBusy(false);
    }
  };

  return (
    <UpdateButton
      update={update}
      current={__APP_VERSION__}
      open={open}
      busy={busy}
      blocked={shift ? tr("app.update_shift") : null}
      error={error ?? (update.failed && !busy ? tr("app.update_not_installed") : null)}
      onToggle={() => {
        setOpen(!open);
        setError(null);
      }}
      onDownload={() => void download()}
      onInstall={() => void install()}
      onPage={() =>
        void openUpdatePage(lang()).catch((e: unknown) => {
          journal("update", `page ${update.version}: ${String(e)}`);
          setError(tr("app.update_page_failed"));
        })
      }
    />
  );
}
