import { useEffect, useState } from "react";
import { ConfirmDialog, setPinFree, SettingsGroup, SettingSwitch } from "@retail/ui-kit";
import { api, type OfflineTest } from "../../api/client";
import { recheckLink, useLink } from "../../api/link";
import { tr } from "../../i18n";

/** Состояние проверочных переключателей этого компьютера; с рабочим сервером их нет (`null`). */
function useTestTools() {
  const [test, setTest] = useState<OfflineTest | null>(null);
  const { offline } = useLink();
  useEffect(() => {
    api.offlineTest().then(setTest, () => undefined);
  }, [offline]);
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
  return { test: test?.available ? test : null, setTest, run };
}

/** «Имитация отсутствия связи» (задача 442) — в «Связи и копиях»; только владельцу и только с сервером разработки. */
export function OfflineTestCard({ session }: { session: string }) {
  const { test, run } = useTestTools();
  if (!test) return null;
  return (
    <SettingsGroup title={tr("settings.test_tools")} hint={tr("settings.test_tools_text")}>
      <SettingSwitch
        name={tr("settings.offline_test")}
        hint={tr("settings.offline_test_hint")}
        on={test.on}
        onSave={(on) => run(() => (on ? api.startOfflineTest(session) : api.stopOfflineTest()), (t) => void recheckLink(t.on))}
      />
    </SettingsGroup>
  );
}

/**
 * «Проверка без PIN-кодов» (ADR-0079) — в «Конфиденциальность и безопасность › Вход» (ADR-0112); только владельцу и
 * только с сервером разработки. Работает и без связи.
 */
export function PinFreeCard({ session }: { session: string }) {
  const { test, setTest, run } = useTestTools();
  const [ask, setAsk] = useState(false);
  if (!test) return null;
  return (
    <SettingsGroup title={tr("settings.test_tools")} hint={tr("settings.test_tools_text")}>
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
            const next = await api.startPinFree(session, by);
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
