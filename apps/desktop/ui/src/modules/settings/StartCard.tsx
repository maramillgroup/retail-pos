import { useCallback, useEffect, useState } from "react";
import { Button, ErrorBanner, PickList, SettingsGroup, Skeleton } from "@retail/ui-kit";
import { api, type Me, type StoreLook } from "../../api/client";
import { useBootPlay } from "../../app/boot-player";
import { tr } from "../../i18n";
import { usePhotos } from "../stock/receipt/photos";
import { useSetting } from "./useSetting";

const ANIMATIONS: [string, string][] = [
  ["stroke", tr("settings.start_stroke")],
  ["firework", tr("settings.start_firework")],
  ["lace", tr("settings.start_lace")],
  ["ribbon", tr("settings.start_ribbon")],
  ["flight", tr("settings.start_flight")],
  ["flower", tr("settings.start_flower")],
  ["neon", tr("settings.start_neon")],
  ["curtain", tr("settings.start_curtain")],
  ["box", tr("settings.start_box")],
  ["pulse", tr("settings.start_pulse")],
  ["medal", tr("settings.start_medal")],
];
/** Названия шрифтов — их имена, не переводятся. */
const FONTS: [string, string][] = [
  ["inter", "Inter"],
  ["montserrat", "Montserrat"],
  ["oswald", "Oswald"],
  ["comfortaa", "Comfortaa"],
  ["cormorant", "Cormorant"],
  ["yeseva", "Yeseva One"],
  ["lobster", "Lobster"],
  ["caveat", "Caveat"],
  ["pacifico", "Pacifico"],
];
/** Показ на весь экран закрывается сам. */
const SHOW_MS = 4500;

export interface StoreStart {
  session: string;
  /** Название магазина. */
  name: string;
  logoId: string | null;
  onStore: (p: Partial<Pick<Me, "store_look">>) => void;
}

/** «Настройки › Внешний вид › Запуск программы» (ADR-0089, 0112): анимация логотипа и шрифт названия магазина с образцом. Общие для компьютеров магазина. */
export function StartCard({ session, name, logoId, onStore }: StoreStart) {
  const [logo] = usePhotos(session, [logoId]);
  const load = useCallback(() => api.storeLook(session), [session]);
  const save = useCallback(
    async (v: StoreLook) => {
      const saved = await api.saveStoreLook(session, v);
      onStore({ store_look: saved });
      return saved;
    },
    [session, onStore],
  );
  const look = useSetting(load, save);
  const [error, setError] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const [full, setFull] = useState(false);
  const closeFull = useCallback(() => setFull(false), []);
  const v = look.value;
  const put = (p: Partial<StoreLook>) => {
    setAgain((n) => n + 1);
    void look.put(p).then(setError);
  };
  // Списком, а не россыпью кнопок (замечание 1420); названия шрифтов — своим шрифтом.
  const pick = (label: string, options: [string, string][], key: keyof StoreLook, fonts = false) => (
    <div className="uk-nset-field">
      <span className="uk-nset-field__label">{label}</span>
      <PickList
        label={label}
        value={v?.[key] ?? ""}
        options={options}
        search={false}
        show={fonts ? (code) => <span className={`uk-font uk-font-${code}`}>{options.find(([c]) => c === code)?.[1]}</span> : undefined}
        onChange={(code) => code !== v?.[key] && put({ [key]: code })}
      />
    </div>
  );
  return (
    <SettingsGroup title={tr("settings.start")} hint={tr("settings.start_text")}>
      {look.error && <ErrorBanner message={look.error} onRetry={() => void look.reload()} />}
      {!v ? (
        !look.error && <Skeleton />
      ) : (
        <div className="uk-start">
          <Sample name={name} logo={logo} look={v} again={again} />
          {pick(tr("settings.start_animation"), ANIMATIONS, "animation")}
          {pick(tr("settings.name_font"), FONTS, "font", true)}
          {error && (
            <p className="uk-set-err" role="alert">
              {error}
            </p>
          )}
          <span className="uk-set-acts">
            <Button onClick={() => setFull(true)}>{tr("settings.start_show")}</Button>
          </span>
          {full && <FullStart name={name} logo={logo} look={v} onClose={closeFull} />}
        </div>
      )}
    </SettingsGroup>
  );
}

function Sample({ name, logo, look, again }: { name: string; logo: string | null; look: StoreLook; again: number }) {
  const box = useBootPlay(name, logo, look.animation, look.font, again);
  return (
    <div className="uk-start__sample" role="img" aria-label={tr("settings.start_sample")}>
      <div ref={box} />
    </div>
  );
}

/** Запуск во всё окно; закрывается сам, нажатием или клавишей. */
function FullStart({ name, logo, look, onClose }: { name: string; logo: string | null; look: StoreLook; onClose: () => void }) {
  const box = useBootPlay(name, logo, look.animation, look.font);
  useEffect(() => {
    const t = window.setTimeout(onClose, SHOW_MS);
    const key = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", key, true);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("keydown", key, true);
    };
  }, [onClose]);
  return (
    <div className="uk-start__full" role="dialog" aria-modal="true" aria-label={tr("settings.start_sample")} onClick={onClose}>
      <div ref={box} />
    </div>
  );
}
