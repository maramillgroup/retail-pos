import { SettingsColumns, SettingsScreen, type NumberSettings } from "@retail/ui-kit";
import { InventoryCard } from "./InventoryCard";
import { NumbersCard } from "./NumbersCard";
import { RegionCard } from "./RegionCard";
import { SalesCard } from "./SalesCard";
import { SettingsTabs } from "./tabs";

/** «Настройки › Общие» (ADR-0112): то, что действует во всём магазине, — числа и округление, продажи сотрудников, инвентаризация, регион и язык. Право — «Компания». */
export function GeneralPage({ session, roles, onNumbers }: { session: string; roles: boolean; onNumbers: (n: NumberSettings) => void }) {
  return (
    <SettingsScreen tabs={<SettingsTabs current="general" company roles={roles} />}>
      <SettingsColumns
        left={
          <>
            <NumbersCard session={session} onNumbers={onNumbers} />
            <SalesCard session={session} />
            <InventoryCard session={session} />
          </>
        }
        right={<RegionCard session={session} />}
      />
    </SettingsScreen>
  );
}
