import { useEffect, useState } from "react";
import { Banner, Button, ConfirmDialog, localRetry, setPinFree, SettingHint, SettingLine, SettingsColumns, SettingsGroup, SettingsScreen, SettingSwitch } from "@retail/ui-kit";
import { api, isLocalServer, type OfflineTest } from "../../api/client";
import { recheckLink, RESTORED_EVENT, useLink } from "../../api/link";
import { tr } from "../../i18n";
import { BackupCards, LinkCards } from "./BackupCards";
import { SettingsTabs } from "./tabs";

/**
 * «Проверка программы»: «Имитация отсутствия связи» (задача 442) и «Проверка без PIN-кодов» (ADR-0079) — только владельцу
 * и только с сервером разработки; работают и без связи.
 */
function TestTools({ session }: { session: string }) {
  const [test, setTest] = useState<OfflineTest | null>(null);
  const [ask, setAsk] = useState(false);
  const { offline } = useLink();
  useEffect(() => {
    api.offlineTest().then(setTest, () => undefined);
  }, [offline]);
  if (!test?.available) return null;
  const run = async (change: () => Promise<OfflineTest>, then: (t: OfflineTest) => void): Promise<string | null> => {
    try {
      const next = await change();
      setTest(next);
      then(next);
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : tr("common.save_failed");
    }
  };
  return (
    <SettingsGroup title={tr("settings.test_tools")} hint={tr("settings.test_tools_text")}>
      <SettingSwitch
        name={tr("settings.offline_test")}
        hint={tr("settings.offline_test_hint")}
        on={test.on}
        onSave={(on) => run(() => (on ? api.startOfflineTest(session) : api.stopOfflineTest()), (t) => void recheckLink(t.on))}
      />
      <SettingSwitch
        name={tr("settings.pin_free")}
        hint={tr("settings.pin_free_hint")}
        on={test.pin_free}
        onSave={async (on) => {
          if (!on) return run(() => api.stopPinFree(session), (t) => setPinFree(t.pin_free));
          setAsk(true);
          return null;
        }}
      />
      {ask && (
        <ConfirmDialog
          anyone
          right="owner"
          variant="pin"
          title={tr("settings.pin_free_question")}
          text={tr("settings.pin_free_text")}
          okLabel={tr("settings.pin_free_on")}
          onConfirm={async (by) => {
            const next = await api.startPinFree(session, by.by === "pin" ? { by: "pin", pin: by.pin, user_id: by.user_id } : { by: "badge", code: by.code });
            setAsk(false);
            setTest(next);
            setPinFree(next.pin_free);
          }}
          onClose={() => setAsk(false)}
        />
      )}
    </SettingsGroup>
  );
}

/** «Этот компьютер»: «Отвязать» — только владелец, с PIN-кодом (замечание 62 к b1.6). */
function ThisComputer({ session, storeName, onUnlink }: { session: string; storeName: string; onUnlink: () => void }) {
  const [ask, setAsk] = useState(false);
  return (
    <SettingsGroup title={tr("settings.this_computer")} hint={tr("settings.computer_linked")}>
      <SettingLine name={tr("settings.store")} summary={storeName} />
      <SettingLine name={tr("settings.unlink_line")} summary={tr("settings.unlink_line_text")}>
        <span className="uk-set-acts">
          <Button variant="danger" onClick={() => setAsk(true)}>
            {tr("settings.unlink_computer")}
          </Button>
        </span>
        <SettingHint>{tr("settings.link_again")}</SettingHint>
      </SettingLine>
      {ask && (
        <ConfirmDialog
          anyone
          right="owner"
          variant="pin"
          title={tr("settings.unlink_computer_question")}
          text={tr("settings.unlink_computer_text", { storeName })}
          okLabel={tr("common.unlink")}
          onConfirm={async (by) => {
            await api.unlinkDeviceByOwner(session, by.by === "pin" ? { by: "pin", pin: by.pin, user_id: by.user_id } : { by: "badge", code: by.code });
            onUnlink();
          }}
          onClose={() => setAsk(false)}
        />
      )}
    </SettingsGroup>
  );
}

/** «Настройки › Связь и копии» (ТЗ 9.9; ADR-0068, 0086). */
export function SyncPage({ session, owner, roles, canRestore, storeName, onUnlink }: { session: string; owner: boolean; roles: boolean; canRestore: boolean; storeName: string; onUnlink: () => void }) {
  const { localFailed } = useLink();
  return (
    <SettingsScreen tabs={<SettingsTabs current="sync" company roles={roles} />}>
      {localFailed && (
        <Banner kind="warn" action={<Button onClick={() => void localRetry()}>{tr("settings.local_retry")}</Button>}>
          {tr("settings.local_failed")}
        </Banner>
      )}
      <SettingsColumns
        left={
          <>
            <LinkCards session={session} />
            <ThisComputer session={session} storeName={storeName} onUnlink={onUnlink} />
          </>
        }
        right={
          <>
            <BackupCards session={session} canRestore={canRestore} onRestored={() => window.dispatchEvent(new Event(RESTORED_EVENT))} />
            {owner && isLocalServer() && <TestTools session={session} />}
          </>
        }
      />
    </SettingsScreen>
  );
}
