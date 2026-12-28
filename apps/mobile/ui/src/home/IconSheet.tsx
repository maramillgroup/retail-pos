import { useEffect, useState } from "react";
import { api } from "@desktop/api/client";
import { prefs } from "@desktop/app/prefs";
import { failText, useEnv } from "../app/env";
import { phonePlatform, shareText } from "../app/phone";
import { fromIcon } from "../app/shopIcon";
import { tr } from "../i18n";
import { Btn, Sheet } from "../ui/parts";

/** Как поставить на экран «Домой» значок с логотипом магазина (ADR-0111, замечание 1143). */
export function IconSheet({ onClose }: { onClose: () => void }) {
  const env = useEnv();
  const { toast } = env;
  const ios = phonePlatform(navigator.userAgent) === "ios";
  // Открыто со значка: новый ставят только из браузера, поэтому сначала — ссылка.
  const old = fromIcon();
  const [link, setLink] = useState<string | null>(null);
  useEffect(() => {
    const device = prefs.deviceToken();
    if (!device) return;
    void api.phoneLink(device).then(
      (p) => setLink(new URL(p.path, window.location.href).href),
      () => undefined,
    );
  }, []);
  const share = async () => {
    if (!link) return;
    try {
      if ((await shareText(link)) === "copied") toast(tr("m.icon_copied"));
    } catch (e) {
      const text = failText(env, e, tr("kit.do_failed"));
      if (text) toast(text);
    }
  };
  const steps = [
    ...(old ? [tr(ios ? "m.icon_open_ios" : "m.icon_open_android"), tr("m.icon_remove")] : []),
    tr(ios ? "m.icon_add_ios" : "m.icon_add_android"),
    ...(ios ? [tr("m.icon_connect")] : []),
  ];
  return (
    <Sheet title={tr("m.icon_title")} onClose={onClose}>
      <ol className="m-todo">
        {steps.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
      {ios && <p className="m-note">{tr("m.icon_shift")}</p>}
      {old && (
        <Btn kind="main" disabled={!link} onClick={() => void share()}>
          {tr("m.icon_share")}
        </Btn>
      )}
    </Sheet>
  );
}
