import { useCallback, useEffect, useState } from "react";
import { ErrorBanner, QrCode, SettingHint, SettingsGroup, Skeleton } from "@retail/ui-kit";
import { api, API_BASE, RequestError } from "../../api/client";
import { prefs } from "../../app/prefs";
import { tr } from "../../i18n";
import { LinkCopy } from "../sales/SignupInvite";

/** «Подключить телефон» (ADR-0111): страница программы со значком и названием этого магазина. */
export function PhoneConnect() {
  const [link, setLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      // Телефон открывает страницу сервера учёта, а не этого компьютера.
      setLink(new URL((await api.phoneLink(prefs.deviceToken() ?? "")).path, API_BASE || window.location.href).href);
    } catch (e) {
      setError(e instanceof RequestError ? e.message : tr("app.data_load_failed"));
    }
  }, []);
  useEffect(() => void load(), [load]);
  return (
    <SettingsGroup title={tr("settings.phone_connect")} hint={tr("settings.phone_connect_hint")}>
      {error && <ErrorBanner message={error} onRetry={() => void load()} />}
      {!link ? (
        !error && <Skeleton />
      ) : (
        <div className="uk-invite">
          <span className="uk-qr-box">
            <QrCode text={link} label={tr("settings.phone_connect_qr")} />
          </span>
          <LinkCopy link={link} label={tr("settings.phone_connect_link")} />
          <SettingHint>{tr("settings.phone_connect_steps")}</SettingHint>
        </div>
      )}
    </SettingsGroup>
  );
}
