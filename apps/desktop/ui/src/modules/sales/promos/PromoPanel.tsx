import { useEffect, useMemo, useState } from "react";
import {
  Button,
  Checkbox,
  CountedInput,
  DateField,
  EmptyPart,
  FormPanel,
  FormTabs,
  MoneyInput,
  NumberField,
  PanelRow,
  PanelSection,
  PanelValue,
  PickList,
  QuickPercents,
  Skeleton,
  dateError,
  dmy,
  fold,
  formatMoney,
  moneyRules,
  numberError,
  numberField,
  parseDmy,
  parseMoneyField,
  parseNumber,
  percentRules,
  plural,
  scrollToFirstError,
  todayIso,
  useNumbers,
  usePhone,
  useScanner,
  type NumberRules,
} from "@retail/ui-kit";
import { noBarcodeText } from "../../../app/scan";
import { api, type ProductRow, type PromoInput, type PromoKind, type PromoPreview, type PromoView } from "../../../api/client";
import { can, errorText, type StockEnv } from "../../stock/env";
import { GoodsPick, pickTools } from "../../stock/GoodsPick";
import { SEASONS } from "../../stock/kinds";
import { PROMO_KINDS, byMoney, hasUnitPrice, kindText, percentText, wholeCheck } from "./model";
import { tr, trForms } from "../../../i18n";

const PAIRS: [string, string, string] = trForms("common.pair_forms");
const DAYS: [string, string, string] = trForms("common.day_forms");
const IDLE = 60;
/** Телефон: частые проценты — нажатием. */
const QUICK = [5, 10, 20, 30, 50];
/** Сколько товаров видно в списке панели; остальные — поиском. */
const SHOWN = 50;

/** Дни до и после дня рождения и после регистрации по умолчанию (ТЗ §7.5). */
const WINDOW = "7";
const SIGNUP = "30";

interface Form {
  name: string;
  kind: PromoKind;
  percent: string;
  money: string;
  checkFrom: string;
  window: string;
  signup: string;
  from: string;
  to: string;
  all: boolean;
}

function initialForm(p: PromoView | null): Form {
  const r = p?.promo;
  const money = (v: number | null | undefined) => (v ? numberField(v / 100) : "");
  return {
    name: r?.name ?? "",
    kind: r?.kind ?? "percent",
    percent: r?.percent_bp ? numberField(r.percent_bp / 100) : "",
    money: money(r?.money),
    checkFrom: money(r?.check_from),
    window: r?.window_days != null ? String(r.window_days) : WINDOW,
    signup: r?.signup_days != null ? String(r.signup_days) : SIGNUP,
    from: dmy(r?.starts_on ?? todayIso()),
    to: r?.ends_on ? dmy(r.ends_on) : "",
    all: r?.all_products ?? false,
  };
}

/**
 * «Новая акция» и «Изменить акцию» (макеты Promos и PromoView; ADR-0065): вид, размер, период, товары — поиском, сканом
 * или кнопками «Без продаж», «Категория…», «Сезон…», «Все товары». Маржу и проверку полей считает сервер.
 */
export function PromoPanel({ env, promo, onSaved, onClose }: { env: StockEnv; promo: PromoView | null; onSaved: (p: PromoView, labels: boolean) => void; onClose: () => void }) {
  const session = env.session;
  const n = useNumbers();
  const [initial] = useState(() => initialForm(promo));
  const [f, setF] = useState<Form>(initial);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [goods, setGoods] = useState<ProductRow[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(promo?.products ?? []));
  const [q, setQ] = useState("");
  const [labels, setLabels] = useState(true);
  const phone = usePhone();
  const [tab, setTab] = useState<"terms" | "goods">("terms");
  const [find, setFind] = useState(false);
  const [preview, setPreview] = useState<PromoPreview | null>(null);

  useEffect(() => {
    let live = true;
    api
      .productList(session)
      .then((d) => live && setGoods(d.rows))
      .catch((e: unknown) => {
        if (!live) return;
        setGoods([]);
        setError(errorText(env, e, tr("promos.goods_load_failed")));
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  const set = (p: Partial<Form>) => {
    setF((x) => ({ ...x, ...p }));
    setErrs((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !(k in p))));
  };
  const choose = (ids: string[], on: boolean) => {
    setPicked((s) => {
      const next = new Set(s);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
    setErrs((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== "goods")));
  };
  const addWhere = (test: (g: ProductRow) => boolean) => {
    set({ all: false });
    choose((goods ?? []).filter((g) => g.qty > 0 && test(g)).map((g) => g.product_id), true);
  };
  // Ответ на скан для камеры телефона.
  const [scanned, setScanned] = useState<string | null>(null);
  useScanner((code) => {
    api
      .barcode(session, code)
      .then(async (b) => {
        const hit = (await api.searchProducts(session, code)).find((p) => p.skus.some((s) => s.sku_id === b.sku_id));
        if (!hit) return;
        choose([hit.product_id], true);
        setScanned(hit.name);
      })
      .catch(() => setErrs((e) => ({ ...e, goods: noBarcodeText(code, tr("promos.code_not_found", { code })) })));
  }, !f.all && !wholeCheck(f.kind), undefined, 3, errs.goods ?? scanned);

  const percentR = { ...percentRules(n), signed: false, min: 0, max: 100 };
  const daysR = (max: number) => ({ decimals: 0, min: 0, max });
  /** Почему набранное не принято («Не больше 100»); поле пустое или ноль — просьба заполнить. */
  const why = (v: string, rules: NumberRules, empty: string) => (v.trim() && numberError(v, rules)) || empty;
  const amount = (v: string) => (numberError(v, moneyRules(n)) ? null : parseMoneyField(v, moneyRules(n)));
  const percent = numberError(f.percent, percentR) ? null : parseNumber(f.percent, percentR);
  const all = f.all || wholeCheck(f.kind);
  const starts = parseDmy(f.from);
  const ends = f.to.trim() ? parseDmy(f.to) : null;

  const check = (): Record<string, string> => {
    const e: Record<string, string> = {};
    if (!f.name.trim()) e.name = tr("promos.enter_name");
    if (byMoney(f.kind)) {
      if (!amount(f.money)) e.money = why(f.money, moneyRules(n), tr("promos.enter_sum"));
    } else if (!percent) e.percent = why(f.percent, percentR, tr("promos.enter_percent"));
    if (f.kind === "check_sum" && !amount(f.checkFrom)) e.checkFrom = why(f.checkFrom, moneyRules(n), tr("promos.enter_check_from"));
    if (f.kind === "birthday") {
      if (parseNumber(f.window, daysR(30)) === null) e.window = tr("promos.days_range", { max: 30 });
      if (parseNumber(f.signup, daysR(365)) === null) e.signup = tr("promos.days_range", { max: 365 });
    }
    if (!starts) e.from = dateError(f.from) ?? tr("promos.enter_start");
    if (f.to.trim()) {
      if (!ends) e.to = dateError(f.to) ?? tr("promos.enter_start");
      else if (starts && ends < starts) e.to = tr("promos.end_before_start");
      else if (ends < todayIso()) e.to = tr("promos.end_passed");
    }
    if (!all && picked.size === 0) e.goods = tr("promos.choose_goods");
    return e;
  };
  const input = (): PromoInput => ({
    name: f.name.trim(),
    kind: f.kind,
    percent_bp: byMoney(f.kind) || percent === null ? null : Math.round(percent * 100),
    money: byMoney(f.kind) ? amount(f.money) : null,
    check_from: f.kind === "check_sum" ? amount(f.checkFrom) : null,
    window_days: f.kind === "birthday" ? Number(f.window) : null,
    signup_days: f.kind === "birthday" ? Number(f.signup) : null,
    starts_on: starts ?? "",
    ends_on: ends,
    all_products: all,
    products: all ? [] : [...picked],
    version: promo?.promo.version ?? null,
  });

  // «Маржа по акции» — как только условия заполнены верно.
  const ready = hasUnitPrice(f.kind) && Object.keys(check()).every((k) => k === "name");
  const body = ready ? JSON.stringify({ ...input(), name: "—" }) : null;
  useEffect(() => {
    setPreview(null);
    if (!body) return;
    let live = true;
    const t = window.setTimeout(() => {
      api
        .previewPromo(session, JSON.parse(body) as PromoInput)
        .then((p) => live && setPreview(p))
        .catch(() => undefined);
    }, 300);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [body, session]);

  const save = async () => {
    setError(null);
    const e = check();
    setErrs(e);
    if (Object.keys(e).length > 0) {
      // Ошибка на другой вкладке — показать её.
      if (tabs) setTab(Object.keys(e).some((k) => k !== "goods") ? "terms" : "goods");
      return void window.setTimeout(scrollToFirstError);
    }
    setBusy(true);
    try {
      const saved = promo ? await api.updatePromo(session, promo.promo.id, input()) : await api.createPromo(session, input());
      onSaved(saved, canLabels && labels);
    } catch (err) {
      setError(errorText(env, err, tr("promos.save_failed")) ?? tr("app.offline_check_internet"));
    } finally {
      setBusy(false);
    }
  };

  const categories = useMemo(() => [...new Set((goods ?? []).filter((g) => g.qty > 0).flatMap((g) => [g.category, ...(g.product_type ? [`${g.category} › ${g.product_type}`] : [])]))].sort((a, b) => a.localeCompare(b)), [goods]);
  const words = fold(q.trim()).split(/\s+/).filter(Boolean);
  // Без поиска — выбранные сверху, дальше остальные товары в наличии.
  const order = useMemo(() => new Set(promo?.products ?? []), [promo]);
  const list = (goods ?? [])
    .filter((g) => (words.length ? words.every((w) => fold(`${g.name} ${g.article} ${g.brand ?? ""}`).includes(w)) : g.qty > 0 || picked.has(g.product_id)))
    .sort((a, b) => Number(order.has(b.product_id)) - Number(order.has(a.product_id)));
  // Этикетки с ценой по акции — только если акция уже действует и у вида есть цена за единицу.
  const canLabels = !promo && hasUnitPrice(f.kind) && can(env, "stock.labels.print") && starts !== null && starts <= todayIso();
  const dirty = JSON.stringify(f) !== JSON.stringify(initial) || [...picked].sort().join() !== [...(promo?.products ?? [])].sort().join();
  const money = (label: string, key: "money" | "checkFrom", hint?: string) => (
    <PanelRow label={label} wide required error={errs[key]} hint={hint}>
      {(id) => <MoneyInput id={id} showError={false} value={f[key]} onChange={(v) => set({ [key]: v })} />}
    </PanelRow>
  );
  const days = (label: string, key: "window" | "signup", max: number) => (
    <PanelRow label={label} wide required error={errs[key]}>
      {(id) => <NumberField id={id} showError={false} rules={daysR(max)} value={f[key]} onChange={(v) => set({ [key]: v })} />}
    </PanelRow>
  );

  // Телефон (ADR-0149): сначала условия, потом товары — списком с отбором.
  const tabs = phone !== null && !wholeCheck(f.kind);
  const stocked = useMemo(() => goods?.filter((g) => g.qty > 0 || order.has(g.product_id)) ?? null, [goods, order]);
  const pickAll = (ids: Set<string>) => {
    setPicked(ids);
    setErrs((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== "goods")));
  };
  const termsMissing = Object.keys(check()).some((k) => k !== "goods");
  const toGoods = () => {
    const e = Object.fromEntries(Object.entries(check()).filter(([k]) => k !== "goods"));
    setErrs(e);
    if (Object.keys(e).length > 0) return scrollToFirstError();
    setTab("goods");
  };
  const dates = (
    <>
      <PanelRow label={tr("kit.period_from")} wide required error={errs.from}>
        {(id) => <DateField id={id} value={f.from} invalid={Boolean(errs.from)} onChange={(v) => set({ from: v })} />}
      </PanelRow>
      <PanelRow label={tr("kit.period_to")} wide error={errs.to} hint={tr("promos.no_end_hint")}>
        {(id) => <DateField id={id} value={f.to} invalid={Boolean(errs.to)} onChange={(v) => set({ to: v })} />}
      </PanelRow>
    </>
  );
  const nameField = (
    <PanelRow label={tr("common.name")} wide required error={errs.name}>
      {(id) => <CountedInput id={id} value={f.name} maxLength={80} placeholder={tr("promos.name_example")} onChange={(v) => set({ name: v })} />}
    </PanelRow>
  );
  const goodsList = !wholeCheck(f.kind) && (
    <PanelSection title={tr("promos.goods")} tools={<span role="status">{f.all ? tr("promos.all_goods") : tr("promos.picked", { count: picked.size })}</span>}>
      <div className="uk-promo-tools">
        <Button variant="secondary" disabled={!goods} onClick={() => addWhere((g) => (g.idle_days ?? 0) >= IDLE)}>
          {tr("promos.idle", { days: `${IDLE}+ ${plural(IDLE, DAYS)}` })}
        </Button>
        <PickList label={tr("promos.add_category")} placeholder={tr("promos.category_dots")} value="" options={categories.map((c): [string, string] => [c, c])} onChange={(v) => addWhere((g) => g.category === v || `${g.category} › ${g.product_type}` === v)} />
        <PickList label={tr("promos.add_season")} placeholder={tr("promos.season_dots")} value="" options={SEASONS} onChange={(v) => addWhere((g) => g.season === v)} />
        <Button variant="secondary" aria-pressed={f.all} onClick={() => set({ all: !f.all })}>
          {f.all ? tr("promos.choose_from_list") : tr("promos.all_goods")}
        </Button>
      </div>
      {errs.goods && (
        <p className="uk-promo-warn uk-sp__field--err" role="alert">
          {errs.goods}
        </p>
      )}
      {f.all ? (
        <p className="uk-promo-note">{tr("promos.all_hint")}</p>
      ) : goods === null ? (
        <Skeleton />
      ) : (
        <>
          <input type="search" className="uk-fp__input uk-promo-search" aria-label={tr("promos.find_goods")} placeholder={tr("common.search_placeholder")} value={q} onChange={(e) => setQ(e.target.value)} />
          {/* Кнопка на месте всегда: с первым выбранным товаром список не сдвигается (замечание 492). */}
          <Button variant="text" disabled={picked.size === 0} onClick={() => setPicked(new Set())}>
            {tr("promos.clear_picked")}
          </Button>
          {list.length > 0 && (
            <ul className="uk-promo-goods" aria-label={tr("promos.goods")}>
              {list.slice(0, SHOWN).map((g) => (
                <li key={g.product_id}>
                  <label>
                    <Checkbox label={g.name} checked={picked.has(g.product_id)} onChange={() => choose([g.product_id], !picked.has(g.product_id))} />
                    <span className="uk-nt-cell">
                      <b>{g.name}</b>
                      <small>
                        {[tr("common.article_short", { article: g.article }), `${g.qty} ${plural(g.qty, PAIRS)}`, g.idle_days ? tr("promos.idle_for", { days: g.idle_days, forms: plural(g.idle_days, DAYS) }) : ""].filter(Boolean).join(" · ")}
                      </small>
                    </span>
                    <span>{formatMoney(g.price)}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          {list.length === 0 && <p className="uk-promo-note">{tr("promos.goods_none")}</p>}
          {list.length > SHOWN && <p className="uk-promo-note">{tr("promos.goods_more", { count: list.length - SHOWN })}</p>}
        </>
      )}
    </PanelSection>
  );

  return (
    <FormPanel
      doc
      place="page"
      title={promo ? tr("promos.edit") : tr("promos.new")}
      subtitle={promo?.promo.name}
      onClose={onClose}
      dirty={dirty}
      error={error}
      note={preview?.margin_bp != null ? tr("promos.margin_about", { margin: percentText(Math.round(preview.margin_bp / 100) * 100) }) : undefined}
      dockStart={tabs && tab === "goods" && !f.all && !termsMissing ? pickTools(phone, find, setFind) : undefined}
      primary={tabs && tab === "goods" && termsMissing ? undefined : tabs && tab === "terms" && !promo ? { label: tr("common.goods"), next: true, checksAll: true, onClick: toGoods } : { label: promo ? tr("kit.save") : tr("promos.launch"), disabled: busy, checksAll: true, onClick: () => void save() }}
    >
      {tabs && (
        <FormTabs
          label={tr("stock.form_parts")}
          value={tab}
          items={[
            ["terms", tr("promos.terms")],
            ["goods", tr("common.goods"), f.all ? undefined : picked.size],
          ]}
          onChange={setTab}
        />
      )}
      {phone && tabs && tab === "goods" && termsMissing ? (
        <EmptyPart title={tr("promos.terms_missing")} text={tr("promos.terms_missing_hint")} icon="pencil" action={tr("promos.to_terms")} onClick={() => (toGoods(), setTab("terms"))} />
      ) : phone && tabs && tab === "goods" ? (
        <>
          {errs.goods && (
            <p className="uk-sp__err uk-sp__err--block" role="alert" data-field-error="">
              {errs.goods}
            </p>
          )}
          <PanelRow label={tr("promos.whole_store")} hint={f.all ? tr("promos.all_hint") : null}>
            {(id) => <Checkbox id={id} label={tr("promos.whole_store")} checked={f.all} onChange={() => set({ all: !f.all })} />}
          </PanelRow>
          {!f.all && <GoodsPick list={{ goods: stocked, failed: false, retry: () => undefined }} find={find} picked={picked} noteOf={(g) => (order.has(g.product_id) ? tr("promos.already_in") : undefined)} onPicked={pickAll} />}
        </>
      ) : (
        <>
          {!phone && nameField}
          {promo ? (
            <PanelValue label={tr("common.kind")} value={kindText(f.kind)} />
          ) : (
            <PanelRow label={tr("common.kind")}>
              {(id) => <PickList id={id} label={tr("common.kind")} value={f.kind} options={PROMO_KINDS} onChange={(v) => set({ kind: v as PromoKind, percent: "", money: "" })} />}
            </PanelRow>
          )}
          {f.kind === "amount" && money(tr("promos.amount_each"), "money", tr("promos.amount_hint"))}
          {f.kind === "fixed_price" && money(tr("promos.kind_fixed_price"), "money", tr("promos.fixed_price_hint"))}
          {!byMoney(f.kind) && (
            <PanelRow label={f.kind === "second_item" ? tr("promos.second_percent") : tr("promos.percent")} wide required error={errs.percent ?? (f.percent.trim() ? numberError(f.percent, percentR) : null)} hint={f.kind === "second_item" ? tr("promos.second_hint") : undefined}>
              {(id) => <NumberField id={id} showError={false} rules={percentR} value={f.percent} onChange={(v) => set({ percent: v })} />}
            </PanelRow>
          )}
          {phone && !byMoney(f.kind) && <QuickPercents value={f.percent} items={QUICK} onPick={(percent) => set({ percent })} />}
          {f.kind === "check_sum" && money(tr("promos.check_from"), "checkFrom", tr("promos.check_hint"))}
          {f.kind === "birthday" && (
            <>
              {days(tr("promos.window_days"), "window", 30)}
              {days(tr("promos.signup_days"), "signup", 365)}
            </>
          )}
          {phone ? <div className="uk-np--grid">{dates}</div> : dates}
          {preview !== null && preview.below_cost > 0 && (
            <p className="uk-promo-warn" role="status">
              {tr("promos.below_cost", { count: preview.below_cost })}
            </p>
          )}
          {f.kind === "birthday" && <p className="uk-promo-note">{tr("promos.birthday_hint")}</p>}
          {phone && nameField}
          {!phone && goodsList}
          {promo && <p className="uk-promo-note">{tr("promos.edit_hint")}</p>}
          {canLabels && (
            <label className="uk-promo-labels">
              <Checkbox label={tr("promos.labels_after")} checked={labels} onChange={() => setLabels(!labels)} />
              <span>{tr("promos.labels_after")}</span>
            </label>
          )}
        </>
      )}
    </FormPanel>
  );
}
