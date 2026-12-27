import { useState, type ReactNode } from "react";
import { go, goBack } from "../app/nav";
import { shareText } from "../app/phone";
import { PhotosShown, usePhotos, type PhotoList } from "../app/photos";
import { useEnv, useLoad, type Env } from "../app/env";
import { tr } from "../i18n";
import { ActionSheet, Block, Chips, Failed, Header, IconBtn, Loading, type ActionItem } from "../ui/parts";

export interface CardSection {
  key: string;
  title: string;
  body: ReactNode;
  /** Уже своими блоками от края до края. */
  bare?: boolean;
}

export interface CardModel {
  /** Над названием: «Товар», «Приёмка». */
  kind: string;
  title: string;
  /** Верх карточки: фото, цена, итог. */
  top?: ReactNode;
  sections: CardSection[];
  actions?: ActionItem[];
  /** Правка и остальные действия — на полном экране. */
  full?: boolean;
  share?: string;
  /** В разделе товаров есть фото — их можно убрать в «⋯». */
  photos?: PhotoList;
  /** Окно печати. */
  print?: (close: () => void) => ReactNode;
}

export interface CardProps {
  id: string;
  parent: string;
  query: URLSearchParams;
  /** Тот же экран из программы для компьютера — для правки. */
  desktop: () => ReactNode;
}

/**
 * Карточка или проведённый документ: вкладки по разделам, вверху печать, остальное — в «⋯». Описание карточки даёт
 * `model`, вид у всех один.
 */
/** Эти записи компьютер открывает адресом `#/stock/receipts/<номер>`, остальные — `?id=`. */
const BY_PATH = /^#\/(stock\/(products|receipts|writeoffs|revaluations)|sales\/customers|money\/shifts)$/;

export function card<T>(load: (env: Env, id: string, query: URLSearchParams) => Promise<T>, model: (data: T, env: Env, reload: () => void) => CardModel) {
  return function Card({ id, parent, query }: CardProps) {
    const env = useEnv();
    const { data, error, reload } = useLoad(`${id}?${query.toString()}`, () => load(env, id, query));
    const [tab, setTab] = useState<string | null>(null);
    const [menu, setMenu] = useState(false);
    const [print, setPrint] = useState(false);
    const m = data && model(data, env, reload);
    const [photos, photoItem] = usePhotos(m?.photos);
    const back = () => goBack(parent);
    if (!m)
      return (
        <>
          <Header title="" onBack={back} />
          {error ? <Failed text={error} onRetry={reload} /> : <Loading />}
        </>
      );
    const current = m.sections.find((s) => s.key === tab) ?? m.sections[0];
    // Смена на компьютере — `#/money/shifts/<номер>`.
    const own = parent === "#/money/cash" ? "#/money/shifts" : parent;
    const actions: ActionItem[] = [
      ...(m.actions ?? []),
      ...(current?.key === "goods" ? photoItem : []),
      {
        key: "share",
        label: tr("kit.share"),
        icon: "share",
        run: () =>
          void shareText(m.share ?? `${m.kind} ${m.title}`).then(
            (how) => how === "copied" && env.toast(tr("m.copied")),
            () => env.toast(tr("kit.share_failed")),
          ),
      },
      ...(m.full === false ? [] : [{ key: "full", label: tr("m.full"), icon: "pencil" as const, run: () => go(BY_PATH.test(own) ? `${own}/${id}?full=1` : `${parent}${parent.includes("?") ? "&" : "?"}id=${id}&full=1`) }]),
    ];
    return (
      <>
        <Header title={m.title} sub={m.kind} onBack={back}>
          <IconBtn icon="barcode" label={tr("m.scan")} onClick={() => go("#/scan")} />
          {m.print && <IconBtn icon="print" label={tr("kit.print")} onClick={() => setPrint(true)} />}
          <IconBtn icon="more" label={tr("m.actions")} onClick={() => setMenu(true)} />
        </Header>
        {m.sections.length > 1 && <Chips label={m.title} items={m.sections.map((s) => ({ key: s.key, label: s.title }))} current={current?.key ?? ""} onPick={setTab} />}
        <div className="m-scroll">
          {error && <Failed text={error} onRetry={reload} />}
          {current === m.sections[0] && m.top}
          <PhotosShown.Provider value={photos}>{current && (current.bare ? current.body : <Block label={current.title}>{current.body}</Block>)}</PhotosShown.Provider>
        </div>
        {menu && <ActionSheet title={m.title} sub={m.kind} actions={actions} onClose={() => setMenu(false)} />}
        {print && m.print?.(() => setPrint(false))}
      </>
    );
  };
}
