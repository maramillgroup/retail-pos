import { useEffect, useState } from "react";
import { Banner, Button, Dialog, PlaceTiles, TextField, fold, latinText } from "@retail/ui-kit";
import { api, type LocationView } from "../../../api/client";
import { tr } from "../../../i18n";
import { errorText, type StockEnv } from "../env";

/** Места, подходящие под набранный код «A1-2» или метку «LA1-2», при любой раскладке. */
export function findPlaces(places: LocationView[], query: string): LocationView[] {
  const q = query.trim();
  if (!q) return places;
  const label = latinText(q).toUpperCase();
  return places.filter((p) => fold(p.code).includes(fold(q)) || p.code.includes(label) || p.label_code.startsWith(label));
}

/** Место по Enter: точный код или метка, иначе — единственное найденное. */
export function exactPlace(places: LocationView[], query: string): LocationView | undefined {
  const label = latinText(query.trim()).toUpperCase();
  const found = findPlaces(places, query);
  return found.find((p) => p.label_code === label || p.code === label) ?? (found.length === 1 ? found[0] : undefined);
}

/** «Выбрать место» — когда сканера под рукой нет или метка не читается (замечание 450). */
export function PlacePicker({ env, onPick, onClose }: { env: StockEnv; onPick: (id: string) => void; onClose: () => void }) {
  const [places, setPlaces] = useState<LocationView[] | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  // Enter могли нажать раньше, чем загрузился список мест: выбор — сразу после загрузки.
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    let live = true;
    api
      .locations(env.session)
      .then((zones) => live && setPlaces(zones.flatMap((z) => z.locations.filter((l) => !l.disabled))))
      .catch((e: unknown) => live && setFail(errorText(env, e, tr("inventory.places_failed"))));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `env` — новый объект при каждой отрисовке
  }, [env.session]);
  useEffect(() => {
    if (!places || !entered) return;
    setEntered(false);
    const one = exactPlace(places, query);
    if (one) onPick(one.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- по Enter и по загрузке списка, а не по набору
  }, [places, entered]);
  const found = findPlaces(places ?? [], query);
  return (
    <Dialog title={tr("inventory.pick_place")} onClose={onClose}>
      <form
        className="uk-dialog__form"
        onSubmit={(e) => {
          e.preventDefault();
          if (query.trim()) setEntered(true);
        }}
      >
        <TextField
          label={tr("inventory.place_code")}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setEntered(false);
          }}
          autoFocus
        />
        {fail && <Banner kind="error">{fail}</Banner>}
        <div className="uk-ptiles-pick">
          <PlaceTiles items={found.map((p) => ({ key: p.id, code: p.code, note: p.description ?? "", state: "todo", onClick: () => onPick(p.id) }))} />
        </div>
        <div className="uk-dialog__actions">
          <Button onClick={onClose}>{tr("kit.cancel")}</Button>
        </div>
      </form>
    </Dialog>
  );
}
