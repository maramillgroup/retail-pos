import { useEffect, useState } from "react";
import { SizePills, SelectBox, Code128, ColumnsMenu, DataTable, NumberField, numberError, PanelRow, parseNumber, FormPanel, type Column, type NumberRules } from "@retail/ui-kit";
import { api, type PlaceGoods, type PlaceRow, type ZoneView } from "../../../api/client";

/**
 * Панели экрана «Места хранения» (макет Places, ADR-0016): место (новое и правка) с кодом, который собирается
 * сам, меткой и «На этом месте»; «Новый стеллаж» — места по числу полок; «Печать меток».
 */

const RACK_RULES: NumberRules = { decimals: 0, min: 1, max: 999 };
const SHELF_RULES: NumberRules = { decimals: 0, min: 0, max: 99 };
const PLACE_SHELF_RULES: NumberRules = { decimals: 0, min: 1, max: 99 };

/** Код места: «A5» или «D1-4» (ТЗ 7.7) — как на сервере. */
export function placeCode(letter: string, rack: string, shelf: string): string {
  const r = Number(rack);
  const s = Number(shelf);
  if (!letter || !Number.isInteger(r) || r < 1) return "—";
  return shelf.trim() && Number.isInteger(s) && s > 0 ? `${letter}${r}-${s}` : `${letter}${r}`;
}

/** «Зона» с «+ Новая зона…»: буква и название новой зоны. */
function ZoneField({
  zones,
  value,
  onChange,
  newZone,
  onNewZone,
  canCreate = true,
}: {
  zones: ZoneView[];
  value: string;
  onChange: (v: string) => void;
  newZone: { letter: string; name: string };
  onNewZone: (z: { letter: string; name: string }) => void;
  /** Существующее место в новую зону не переносится — зона заводится отдельно (замечание 70 к b1.2). */
  canCreate?: boolean;
}) {
  const [latinHint, setLatinHint] = useState(false);
  return (
    <>
      <PanelRow label="Зона" required>
        {(id) => (
          <SelectBox id={id} value={value} onChange={(e) => onChange(e.target.value)}>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.letter} — {z.name}
              </option>
            ))}
            {canCreate && <option value="+">+ Новая зона…</option>}
          </SelectBox>
        )}
      </PanelRow>
      {value === "+" && (
        <>
          {/* Русская буква молча не вводилась — теперь подсказка (замечание 70 к b1.2). */}
          <PanelRow label="Буква зоны" required error={latinHint ? "Только латинская буква: A–Z" : null} hint="Латинская буква: A–Z">
            {(id) => (
              <input
                id={id}
                type="text"
                maxLength={1}
                className="uk-sp__short"
                value={newZone.letter}
                onChange={(e) => {
                  const raw = e.target.value.toUpperCase();
                  const latin = raw.replace(/[^A-Z]/g, "");
                  setLatinHint(raw !== "" && latin === "");
                  onNewZone({ ...newZone, letter: latin });
                }}
              />
            )}
          </PanelRow>
          <PanelRow label="Название зоны" required>
            {(id) => <input id={id} type="text" maxLength={40} placeholder="например, Склад" value={newZone.name} onChange={(e) => onNewZone({ ...newZone, name: e.target.value })} />}
          </PanelRow>
        </>
      )}
    </>
  );
}

/** Зона: выбранная или новая (создаётся на сервере перед местом). */
async function zoneId(session: string, value: string, newZone: { letter: string; name: string }): Promise<{ id: string; letter: string }> {
  if (value !== "+") throw new Error("internal");
  if (!newZone.name.trim()) throw new Error("Введите название зоны");
  const z = await api.createZone(session, { letter: newZone.letter || null, name: newZone.name.trim() });
  return { id: z.id, letter: z.letter };
}

export function PlacePanel({
  session,
  zones,
  row,
  onSaved,
  onPrint,
  onClose,
}: {
  session: string;
  zones: ZoneView[];
  /** `null` — новое место. */
  row: PlaceRow | null;
  onSaved: (note: string) => void;
  onPrint: (row: PlaceRow) => void;
  onClose: () => void;
}) {
  const [zone, setZone] = useState(row?.zone_id ?? zones[0]?.id ?? "+");
  const [newZone, setNewZone] = useState({ letter: "", name: "" });
  const [rack, setRack] = useState(row ? String(row.place.rack) : "");
  const [shelf, setShelf] = useState(row?.place.shelf ? String(row.place.shelf) : "");
  const [description, setDescription] = useState(row?.place.description ?? "");
  const [goods, setGoods] = useState<PlaceGoods[] | null>(row && row.qty > 0 ? null : []);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [goodsView, setGoodsView] = useState({ order: ["name", "sizes", "qty"], hidden: [] as string[] });
  const letter = zone === "+" ? newZone.letter : (zones.find((z) => z.id === zone)?.letter ?? "");
  const code = placeCode(letter, rack, shelf);
  // Такое место уже есть — ошибка у поля сразу, как в «Новом стеллаже»; смена зоны, стеллажа или полки её убирает
  // (замечания 12, 13 к b1.5).
  const rackNo = parseNumber(rack, RACK_RULES);
  const shelfNo = shelf.trim() ? parseNumber(shelf, PLACE_SHELF_RULES) : null;
  const taken =
    zone !== "+" && rackNo !== null
      ? zones.find((z) => z.id === zone)?.locations.find((l) => l.rack === rackNo && (l.shelf ?? null) === shelfNo && l.id !== row?.place.id)
      : undefined;
  const takenErr = taken ? `Место ${code} уже есть — выберите другой стеллаж или полку` : null;

  useEffect(() => {
    if (!row || row.qty === 0) return;
    let live = true;
    void api
      .placeGoods(session, row.place.id)
      .then((g) => live && setGoods(g))
      .catch(() => live && setGoods([]));
    return () => {
      live = false;
    };
  }, [session, row]);

  const save = async () => {
    setError(null);
    if (!Number.isInteger(Number(rack)) || Number(rack) < 1) return setError("Номер стеллажа — от 1 до 999");
    if (shelf.trim() && (!Number.isInteger(Number(shelf)) || Number(shelf) < 1)) return setError("Полка — число от 1 до 99 или пусто");
    setBusy(true);
    try {
      const z = zone === "+" ? (await zoneId(session, zone, newZone)).id : zone;
      const body = { zone_id: z, rack: Number(rack), shelf: shelf.trim() ? Number(shelf) : null, description: description.trim() || null };
      if (row) await api.updatePlace(session, row.place.id, body);
      else await api.createPlace(session, body);
      onSaved(row ? "Место сохранено" : `Место ${code} добавлено`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось сохранить место");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!row) return;
    setBusy(true);
    try {
      await api.disablePlace(session, row.place.id);
      onSaved(`Место ${row.place.code} убрано: в старых документах оно останется`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось убрать место");
    } finally {
      setBusy(false);
    }
  };

  const goodsCols: Column<PlaceGoods>[] = [
    {
      key: "name",
      title: "Товар",
      render: (g) => (
        <span className="uk-pc__text">
          <span className="uk-pc__name">{g.name}</span>
          <span className="uk-pc__art">арт. {g.article}</span>
        </span>
      ),
    },
    { key: "sizes", title: "Размеры", render: (g) => <SizePills sizes={g.sizes.map((label) => ({ label }))} /> },
    { key: "qty", title: "Количество", render: (g) => g.qty },
  ];
  const busyPlace = Boolean(row && row.qty > 0);

  return (
    <FormPanel
      title={row ? `Место ${row.place.code}` : "Новое место"}
      onClose={onClose}
      note={row && busyPlace ? "Чтобы убрать место, сначала переложите товар" : undefined}
      remove={row && !busyPlace ? { label: "Убрать место", disabled: busy, onClick: () => void remove() } : undefined}
      secondary={row ? { label: "Печать метки", onClick: () => onPrint(row) } : undefined}
      primary={{ label: row ? "Сохранить" : "Добавить место", disabled: busy || Boolean(takenErr), onClick: () => void save() }}
    >
      {error && (
        <span className="uk-cf__error" role="alert">
          {error}
        </span>
      )}
      <ZoneField zones={zones} value={zone} onChange={setZone} newZone={newZone} onNewZone={setNewZone} canCreate={!row} />
      {/* Общее числовое поле: буквы и «999» — ошибка у поля, а не молчаливая правка (замечание 1 к b1.4). */}
      {/* Занятое место — ошибка у того поля, которое меняли последним: есть полка — у полки (замечание 207). */}
      <PanelRow label="Стеллаж" required error={numberError(rack, RACK_RULES) ?? (shelf.trim() ? null : takenErr)}>
        {(id) => <NumberField id={id} className="uk-sp__short" rules={RACK_RULES} showError={false} value={rack} onChange={setRack} />}
      </PanelRow>
      {/* Подсказка — под своим полем (замечание 74 к b1.6). */}
      <PanelRow label="Полка" error={numberError(shelf, PLACE_SHELF_RULES) ?? (shelf.trim() ? takenErr : null)} hint="Необязательна: без неё код короче — A5">
        {(id) => <NumberField id={id} className="uk-sp__short" placeholder="нет" rules={PLACE_SHELF_RULES} showError={false} value={shelf} onChange={setShelf} />}
      </PanelRow>
      <div className="uk-sp__row">
        <span className="uk-sp__label">Код места</span>
        {/* Пока нет зоны и стеллажа — не «——», а пояснение (замечание 74 к b1.6). */}
        {code === "—" ? <span className="uk-sp__note">появится, когда выберете зону и стеллаж</span> : <span className="uk-place-code">{code}</span>}
        {code !== "—" && <span className="uk-sp__note">формируется автоматически</span>}
      </div>
      <PanelRow label="Описание">
        {(id) => <input id={id} type="text" maxLength={60} placeholder="например, у окна или у примерочной" value={description} onChange={(e) => setDescription(e.target.value)} />}
      </PanelRow>
      <h3 className="uk-sp__h3">Метка</h3>
      {/* Код существующего места меняется — метку на стеллаже нужно заменить (замечание 207). */}
      {row && !taken && code !== "—" && code !== row.place.code && (
        <span className="uk-sp__warn" role="status">
          Код места изменится: {row.place.code} → {code}. Напечатайте новую метку и замените её на стеллаже
        </span>
      )}
      {code === "—" ? (
        <span className="uk-sp__note">Метка появится вместе с кодом места</span>
      ) : taken ? (
        // Код занят — превью метки не показывает чужой код (замечание 207).
        <span className="uk-sp__note">Метка появится, когда выберете свободный стеллаж или полку</span>
      ) : (
        <div className="uk-place-label">
          <Code128 value={`L${code}`} />
          <span className="uk-place-label__code">{code}</span>
        </div>
      )}
      {row && goods && goods.length > 0 && (
        <div className="uk-sp__section">
          <div className="uk-sp__section-head">
            <h3 className="uk-sp__h3">На этом месте · {goods.length} тов.</h3>
            <ColumnsMenu
              columns={goodsCols.map((c, i) => ({ key: c.key, title: c.title, locked: i === 0 }))}
              order={goodsView.order}
              hidden={goodsView.hidden}
              onChange={(n) => setGoodsView({ order: n.order, hidden: n.hidden })}
              onReset={() => setGoodsView({ order: ["name", "sizes", "qty"], hidden: [] })}
            />
          </div>
          <DataTable caption="Товары на месте" columns={goodsCols} rows={goods} rowKey={(g) => g.product_id} order={goodsView.order} hidden={goodsView.hidden} />
        </div>
      )}
    </FormPanel>
  );
}

export function RackPanel({
  session,
  zones,
  onSaved,
  onClose,
}: {
  session: string;
  zones: ZoneView[];
  /** `print` — «Сразу напечатать метки». */
  onSaved: (note: string, ids: string[], print: boolean) => void;
  onClose: () => void;
}) {
  const [zone, setZone] = useState(zones[0]?.id ?? "+");
  const [newZone, setNewZone] = useState({ letter: "", name: "" });
  const [rack, setRack] = useState("");
  const [shelves, setShelves] = useState("");
  const [description, setDescription] = useState("");
  const [print, setPrint] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const letter = zone === "+" ? newZone.letter : (zones.find((z) => z.id === zone)?.letter ?? "");
  // Общее числовое поле: «Полок 999» и буквы — ошибка у поля, а не молчаливая правка (замечание 69 к b1.2, 24 к b1.3).
  const n = parseNumber(shelves, SHELF_RULES) ?? 0;
  const shelvesError = numberError(shelves, SHELF_RULES);
  const rackNo = parseNumber(rack, RACK_RULES) ?? 0;
  const existing = zone !== "+" && rackNo >= 1 ? (zones.find((z) => z.id === zone)?.locations.filter((l) => l.rack === rackNo) ?? []) : [];
  // Такой стеллаж уже есть — ошибка у номера и «Создать места» неактивна (замечание 24 к b1.3).
  const rackError =
    numberError(rack, RACK_RULES) ??
    (existing.length > 0 ? `Стеллаж ${placeCode(letter, String(rackNo), "")} уже есть (мест: ${existing.length}) — возьмите другой номер или добавьте полку через «Новое место»` : null);
  const codes = rackNo >= 1 && !shelvesError && !rackError ? (n > 0 ? Array.from({ length: n }, (_, i) => placeCode(letter, String(rackNo), String(i + 1))) : [placeCode(letter, String(rackNo), "")]) : [];

  const save = async () => {
    setError(null);
    if (!(rackNo >= 1)) return setError("Номер стеллажа — от 1 до 999");
    setBusy(true);
    try {
      const z = zone === "+" ? (await zoneId(session, zone, newZone)).id : zone;
      const created = await api.createRack(session, { zone_id: z, rack: rackNo, shelves: n, description: description.trim() || null });
      onSaved(`Создано мест: ${created.length}${print ? ", метки отправлены на принтер" : ""}`, created.map((c) => c.id), print);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось создать места");
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormPanel
      title="Новый стеллаж"
      onClose={onClose}
      primary={{ label: `Создать места · ${codes.length}`, disabled: busy || codes.length === 0, onClick: () => void save() }}
    >
      {error && (
        <span className="uk-cf__error" role="alert">
          {error}
        </span>
      )}
      <ZoneField zones={zones} value={zone} onChange={setZone} newZone={newZone} onNewZone={setNewZone} />
      {/* Одно название поля во всех панелях мест — «Стеллаж» (замечание 74 к b1.6). */}
      <PanelRow label="Стеллаж" required error={rackError}>
        {(id) => <NumberField id={id} className="uk-sp__short" rules={RACK_RULES} showError={false} value={rack} onChange={setRack} />}
      </PanelRow>
      <PanelRow label="Полок" error={shelvesError} hint="0 — стеллаж без полок, будет одно место">
        {(id) => <NumberField id={id} className="uk-sp__short" rules={SHELF_RULES} showError={false} value={shelves} onChange={setShelves} />}
      </PanelRow>
      <PanelRow label="Описание">
        {(id) => <input id={id} type="text" maxLength={60} placeholder="например, у окна или у примерочной" value={description} onChange={(e) => setDescription(e.target.value)} />}
      </PanelRow>
      {codes.length > 0 && (
        <div className="uk-place-new">
          <b>Будут созданы места: {codes.length}</b>
          <span className="uk-place-new__codes">
            {codes.map((c) => (
              <span key={c}>{c}</span>
            ))}
          </span>
        </div>
      )}
      <label className="uk-sp__check">
        <input type="checkbox" checked={print} onChange={(e) => setPrint(e.target.checked)} />
        Сразу напечатать метки
      </label>
    </FormPanel>
  );
}

export type LabelSize = "58x40" | "100x50";
export type LabelPrinter = "label" | "a4";

export function PrintPanel({
  zones,
  rows,
  onPrint,
  onClose,
}: {
  zones: ZoneView[];
  rows: PlaceRow[];
  onPrint: (rows: PlaceRow[], size: LabelSize, printer: LabelPrinter) => void;
  onClose: () => void;
}) {
  const [which, setWhich] = useState("all");
  const [size, setSize] = useState<LabelSize>("58x40");
  const [printer, setPrinter] = useState<LabelPrinter>("label");
  const chosen = which === "all" ? rows : which === "new" ? rows.filter((r) => !r.place.label_printed) : rows.filter((r) => r.zone_id === which);
  return (
    <FormPanel
      title="Печать меток"
      onClose={onClose}
      primary={{ label: `Напечатать · ${chosen.length}`, disabled: chosen.length === 0, onClick: () => onPrint(chosen, size, printer) }}
    >
      <PanelRow label="Какие места">
        {(id) => (
          <SelectBox id={id} value={which} onChange={(e) => setWhich(e.target.value)}>
            <option value="all">Все места · {rows.length}</option>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>
                Зона {z.letter} — {z.name}
              </option>
            ))}
            <option value="new">Только новые, без меток</option>
          </SelectBox>
        )}
      </PanelRow>
      <PanelRow label="Размер метки">
        {(id) => (
          <SelectBox id={id} value={size} onChange={(e) => setSize(e.target.value as LabelSize)}>
            <option value="58x40">58×40 мм — на полку</option>
            <option value="100x50">100×50 мм — крупная, на стеллаж</option>
          </SelectBox>
        )}
      </PanelRow>
      <PanelRow label="Принтер">
        {(id) => (
          <SelectBox id={id} value={printer} onChange={(e) => setPrinter(e.target.value as LabelPrinter)}>
            <option value="label">Принтер этикеток</option>
            <option value="a4">Обычный принтер, А4</option>
          </SelectBox>
        )}
      </PanelRow>
      <span className="uk-sp__note">На метке: крупный код места и штрихкод — видно издалека и легко сканировать.</span>
      <div className="uk-place-label">
        <Code128 value={`L${chosen[0]?.place.code ?? "A1"}`} />
        <span className="uk-place-label__code">{chosen[0]?.place.code ?? "A1"}</span>
      </div>
    </FormPanel>
  );
}
