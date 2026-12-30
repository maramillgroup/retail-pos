import { useState, type ReactNode } from "react";
import { api } from "@desktop/api/client";
import { prefs } from "@desktop/app/prefs";
import { useEnv } from "../app/env";
import { go, goBack, goRoot } from "../app/nav";
import { inApp, phonePrefs, savePhonePrefs } from "../app/phone";
import { tabsOf } from "../app/sections";
import { tr } from "../i18n";
import { PinSheet } from "../ui/Pin";
import { SupportLines } from "./SupportLines";
import { IconSheet } from "./IconSheet";
import { ListLook } from "./ListLook";
import { Block, Chips, Header, IconBtn, Line, PickSheet, Seg, Switch } from "../ui/parts";

/** «server-v0.1.0-b1.21-phone.1» → «b1.21-phone.1»: сборка — как у программы на компьютере (замечание 1116). */
export const buildName = (v: string) => /b\d+\.\d+.*$/.exec(v)?.[0] ?? v;

/** «Настройки › Этот телефон»: действует только на этом телефоне. */
export function PhonePage({ onUnlink, full }: { onUnlink: () => void; /** У роли есть «Настройки»: видны и остальные вкладки. */ full: boolean }) {
  const env = useEnv();
  const [p, setP] = useState(phonePrefs);
  const [open, setOpen] = useState<"start" | "unlink" | "lists" | "icon" | null>(null);
  const save = (x: Partial<typeof p>) => setP(savePhonePrefs(x));
  const tabs = tabsOf(env.me, "settings");
  const starts = env.me.menu.map((m) => ({ key: m.section as string, label: m.title }));
  const start = starts.find((s) => s.key === p.start)?.label ?? tr("m.home");
  const chips: ReactNode = <Chips label={tr("settings.settings")} items={tabs} current="phone" onPick={(k) => goRoot(tabs.find((t) => t.key === k)?.href ?? "#/")} />;
  return (
    <>
      <Header title={tr(full ? "settings.settings" : "m.phone_page")} onBack={() => goBack("#/home")}>
        <IconBtn icon="search" label={tr("kit.search")} onClick={() => go("#/search")} />
      </Header>
      {full && chips}
      <div className="m-scroll">
        <Block label={tr("m.phone_page")}>
          <Line title={tr("m.start_screen")} value={start} onClick={() => setOpen("start")} />
          <span className="m-label m-gap">{tr("m.list_look")}</span>
          <Seg label={tr("m.list_look")} value={p.look} options={[["rows", tr("m.look_rows")], ["compact", tr("m.look_compact")]] as const} onChange={(look) => save({ look })} />
          <Line title={tr("m.list_fields")} sub={tr("m.list_fields_sub")} onClick={() => setOpen("lists")} />
          <Switch label={tr("m.scan_sound")} on={p.vibrate} onChange={(vibrate) => save({ vibrate })} />
          {!inApp() && <Line title={tr("m.icon_title")} onClick={() => setOpen("icon")} />}
        </Block>
        <Block label={env.me.display_name}>
          <Line title={tr("app.my_profile")} sub={`${env.me.display_name} · ${env.me.role_name}`} onClick={() => go("#/staff/me")} />
          <Line title={tr("m.device_type")} value={tr(env.me.own_device ? "m.device_personal" : "m.device_shared")} onClick={env.me.permissions.includes("settings.devices") ? () => go(`#/settings/security?card=${encodeURIComponent(tr("settings.devices_of_store"))}`) : undefined} />
          <Line title={tr("common.appearance")} onClick={() => go("#/settings/look")} />
        </Block>
        <Block title={tr("m.about")}>
          <Line title={env.me.store_name} value={prefs.storeName() === env.me.store_name ? undefined : prefs.storeName()} />
          <Line title={tr("m.version")} value={buildName(__APP_VERSION__)} />
          <SupportLines />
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
      {open === "icon" && <IconSheet onClose={() => setOpen(null)} />}
      {open === "lists" && <ListLook onClose={() => setOpen(null)} />}
    </>
  );
}
