import { useEffect, useState, type ReactNode } from "react";
import { api, type FaceStatus } from "@desktop/api/client";
import { prefs } from "@desktop/app/prefs";
import { ProfilePanel } from "@desktop/app/Profile";
import { failText, useEnv } from "../app/env";
import { faceChanged, faceText, useFaceAvailable } from "../app/face";
import { go, goBack, goRoot } from "../app/nav";
import { inApp, phonePrefs, savePhonePrefs } from "../app/phone";
import { tabsOf } from "../app/sections";
import { tr } from "../i18n";
import { FaceSheet } from "../ui/FaceSheet";
import { PinSheet } from "../ui/Pin";
import { IconSheet } from "./IconSheet";
import { Block, Chips, Header, IconBtn, Line, PickSheet, Seg, Switch } from "../ui/parts";

/** «server-v0.1.0-b1.21-phone.1» → «b1.21-phone.1»: сборка — как у программы на компьютере (замечание 1116). */
export const buildName = (v: string) => /b\d+\.\d+.*$/.exec(v)?.[0] ?? v;

/** «Настройки › Этот телефон»: действует только на этом телефоне. */
export function PhonePage({ onUnlink, onMenu }: { onUnlink: () => void; onMenu?: () => void }) {
  const env = useEnv();
  const [p, setP] = useState(phonePrefs);
  const [open, setOpen] = useState<"start" | "unlink" | "profile" | "face" | "icon" | null>(null);
  const save = (x: Partial<typeof p>) => setP(savePhonePrefs(x));
  const canFace = useFaceAvailable();
  const [face, setFace] = useState<FaceStatus | null>(null);
  const { session, toast } = env;
  const loadFace = () => void api.faceStatus(session).then(setFace, () => undefined);
  useEffect(() => void api.faceStatus(session).then(setFace, () => undefined), [session]);
  const mine = face?.user_id === env.me.user_id;
  const switchFace = async (on: boolean) => {
    if (on) return setOpen("face");
    try {
      await api.faceDisable(session);
      faceChanged();
      loadFace();
    } catch (e) {
      const text = failText(env, e, tr("kit.do_failed"));
      if (text) toast(text);
    }
  };
  const tabs = tabsOf(env.me, "settings");
  const starts = env.me.menu.map((m) => ({ key: m.section as string, label: m.title }));
  const start = starts.find((s) => s.key === p.start)?.label ?? tr("m.home");
  const chips: ReactNode = <Chips label={tr("settings.settings")} items={tabs} current="phone" onPick={(k) => goRoot(tabs.find((t) => t.key === k)?.href ?? "#/")} />;
  return (
    <>
      <Header title={tr(onMenu ? "settings.settings" : "m.phone_page")} onMenu={onMenu} onBack={onMenu ? undefined : () => goBack("#/")}>
        <IconBtn icon="search" label={tr("kit.search")} onClick={() => go("#/search")} />
      </Header>
      {onMenu && chips}
      <div className="m-scroll">
        <Block label={tr("m.phone_page")}>
          <Line title={tr("m.start_screen")} value={start} onClick={() => setOpen("start")} />
          <span className="m-label m-gap">{tr("m.list_look")}</span>
          <Seg label={tr("m.list_look")} value={p.look} options={[["rows", tr("m.look_rows")], ["compact", tr("m.look_compact")]] as const} onChange={(look) => save({ look })} />
          <Switch label={tr("m.scan_sound")} on={p.vibrate} onChange={(vibrate) => save({ vibrate })} />
          {!inApp() && <Line title={tr("m.icon_title")} onClick={() => setOpen("icon")} />}
        </Block>
        <Block label={env.me.display_name}>
          <Line title={tr("app.my_profile")} sub={`${env.me.display_name} · ${env.me.role_name}`} onClick={() => setOpen("profile")} />
          {face && <Line title={tr("m.device_type")} value={tr(face.own_device ? "m.device_personal" : "m.device_shared")} onClick={env.me.permissions.includes("settings.devices") ? () => go(`#/settings/security?card=${encodeURIComponent(tr("settings.devices_of_store"))}`) : undefined} />}
          {face && !face.own_device && <Line title={faceText.title()} sub={tr("m.face_shared")} />}
          {canFace && face?.own_device && <Switch label={faceText.title()} sub={tr("m.face_what")} on={mine} onChange={(on) => void switchFace(on)} />}
          {canFace === false && face?.own_device && <Line title={faceText.title()} sub={faceText.absent()} />}
          <Line title={tr("common.appearance")} onClick={() => go("#/settings/look")} />
        </Block>
        <Block title={tr("m.about")}>
          <Line title={env.me.store_name} value={prefs.storeName() === env.me.store_name ? undefined : prefs.storeName()} />
          <Line title={tr("m.version")} value={buildName(__APP_VERSION__)} />
          <Line title={tr("m.unlink")} tone="bad" onClick={() => setOpen("unlink")} />
        </Block>
      </div>
      {open === "start" && (
        <PickSheet
          title={tr("m.start_screen")}
          options={starts}
          value={p.start || "home"}
          onPick={(k) => {
            save({ start: k });
            setOpen(null);
          }}
          onClose={() => setOpen(null)}
        />
      )}
      {open === "unlink" && (
        <PinSheet
          title={tr("m.unlink")}
          text={tr("m.unlink_text")}
          right="owner"
          onConfirm={async (by) => {
            await api.unlinkDeviceByOwner(env.session, by);
            onUnlink();
          }}
          onClose={() => setOpen(null)}
        />
      )}
      {open === "face" && (
        <FaceSheet
          known={null}
          onDone={() => {
            setOpen(null);
            loadFace();
          }}
          onClose={() => setOpen(null)}
        />
      )}
      {open === "icon" && <IconSheet onClose={() => setOpen(null)} />}
      {open === "profile" && <ProfilePanel session={env.session} name={env.me.display_name} role={env.me.role_name} onClose={() => setOpen(null)} />}
    </>
  );
}
