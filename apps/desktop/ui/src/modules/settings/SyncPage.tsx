import { Banner, Button, localRetry, SettingsColumns, SettingsScreen } from "@retail/ui-kit";
import { isLocalServer } from "../../api/client";
import { RESTORED_EVENT, useLink } from "../../api/link";
import { tr } from "../../i18n";
import { BackupCards, LinkCards } from "./BackupCards";
import { SettingsTabs } from "./tabs";
import { OfflineTestCard } from "./TestTools";

/** «Настройки › Связь и копии» (ТЗ 9.9; ADR-0068, 0086, 0112). */
export function SyncPage({ session, owner, roles, canRestore }: { session: string; owner: boolean; roles: boolean; canRestore: boolean }) {
  const { localFailed } = useLink();
  return (
    <SettingsScreen tabs={<SettingsTabs current="sync" company roles={roles} />}>
      {localFailed && (
        <Banner kind="warn" action={<Button onClick={() => void localRetry()}>{tr("settings.local_retry")}</Button>}>
          {tr("settings.local_failed")}
        </Banner>
      )}
      <SettingsColumns
        left={<LinkCards />}
        right={
          <>
            <BackupCards session={session} canRestore={canRestore} onRestored={() => window.dispatchEvent(new Event(RESTORED_EVENT))} />
            {owner && isLocalServer() && <OfflineTestCard session={session} />}
          </>
        }
      />
    </SettingsScreen>
  );
}
