import { useEffect, useRef } from "react";
import { Button } from "./components";
import { lang, tr } from "./i18n";
import { Icon } from "./icons";
import type { AppUpdate } from "./native";

/**
 * Обновление программы (ADR-0105): значок загрузки в верхней полосе — только когда вышла новая версия — и окно под ним:
 * загрузка, её ход, установка. `blocked` — почему ставить сейчас нельзя.
 */
export function UpdateButton({
  update,
  current,
  open,
  busy,
  blocked,
  error,
  onToggle,
  onDownload,
  onInstall,
  onPage,
}: {
  update: AppUpdate;
  /** Установленная версия. */
  current: string;
  open: boolean;
  /** Идёт установка. */
  busy: boolean;
  blocked: string | null;
  error: string | null;
  onToggle: () => void;
  onDownload: () => void;
  onInstall: () => void;
  onPage: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const toggle = useRef(onToggle);
  toggle.current = onToggle;
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => !box.current?.contains(e.target as Node) && toggle.current();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && toggle.current();
    document.addEventListener("mousedown", down);
    window.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", down);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);
  const changes = update.changes?.[lang()] ?? [];
  const loading = update.percent !== null;
  const text = busy ? tr("kit.update_installing") : loading ? tr("kit.update_percent", { percent: update.percent ?? 0 }) : update.ready ? (blocked ?? tr("kit.update_ready")) : tr("kit.update_background");
  return (
    <div className="uk-upd" ref={box}>
      <button type="button" className="uk-topbar__ic uk-upd__btn" aria-haspopup="dialog" aria-expanded={open} aria-label={tr("kit.update_named", { version: update.version })} data-tip={tr("kit.update")} onClick={onToggle}>
        <Icon name="download" size={20} strokeWidth={2} />
      </button>
      {open && (
        <section className="uk-upd__panel" role="dialog" aria-label={tr("kit.update")}>
          <h2>{tr("kit.update")}</h2>
          <p className="uk-upd__ver">
            <b>{tr("kit.update_version", { version: update.version })}</b>
            <span>{tr("kit.update_current", { version: current })}</span>
          </p>
          {changes.length > 0 && (
            <div className="uk-upd__new">
              <h3>{tr("kit.update_changes")}</h3>
              <ul>
                {changes.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </div>
          )}
          {update.page && (
            <button type="button" className="uk-upd__more" onClick={onPage}>
              {tr("kit.update_page")}
            </button>
          )}
          {loading && <progress className="uk-progress" aria-label={tr("kit.update_loading")} value={update.percent ?? 0} max={100} />}
          {error && (
            <p className="uk-upd__err" role="alert">
              {error}
            </p>
          )}
          <p role="status">{text}</p>
          {!loading && (
            <Button variant="primary" disabled={busy || (update.ready && blocked !== null)} onClick={update.ready ? onInstall : onDownload}>
              {update.ready ? tr("kit.update_install") : tr("kit.update_download")}
            </Button>
          )}
        </section>
      )}
    </div>
  );
}
