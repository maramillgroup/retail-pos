import { useState, type ReactNode } from "react";
import type { MoreItem } from "@retail/ui-kit";
import { act, type ActScreen } from "../app/Act";
import { go, goBack } from "../app/nav";
import { PhotosShown, usePhotos, type PhotoList } from "../app/photos";
import { useEnv, useLoad, type Env } from "../app/env";
import { tr } from "../i18n";
import { Bar } from "../ui/Bar";
import { Block, Chips, Failed, Header, IconBtn, Loading } from "../ui/parts";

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
  /** Действия внизу экрана, все сразу; красное ставится последним. */
  actions?: MoreItem[];
  /** «Изменить» — форма этой записи из программы для компьютера; причина строкой — почему сейчас нельзя. */
  edit?: boolean | string;
  /** «Поделиться»: окно экрана компьютера или своё. */
  share?: ActScreen | ((close: () => void) => ReactNode);
  /** Документ, а не карточка. */
  doc?: boolean;
  /** В разделе товаров есть фото — их можно убрать в «Виде списков». */
  photos?: PhotoList;
}

export interface CardProps {
  id: string;
  parent: string;
  query: URLSearchParams;
  /** Тот же экран из программы для компьютера — для правки. */
  desktop: () => ReactNode;
}

/**
 * Карточка или проведённый документ: вкладки по разделам, вверху лупа, все действия — внизу экрана (ADR-0127). У документа лупы нет, у действий свои места (ADR-0149).
 * Описание карточки даёт `model`, вид у всех один.
 */
/** Эти записи компьютер открывает адресом `#/stock/receipts/<номер>`, остальные — `?id=`. */
const BY_PATH = /^#\/(stock\/(products|receipts|writeoffs|revaluations)|partners\/customers|money\/shifts)$/;

export function card<T>(load: (env: Env, id: string, query: URLSearchParams) => Promise<T>, model: (data: T, env: Env, reload: () => void, query: URLSearchParams, gone: () => void) => CardModel) {
  return function Card({ id, parent, query }: CardProps) {
    const env = useEnv();
    const { data, error, reload } = useLoad(`${id}?${query.toString()}`, () => load(env, id, query));
    const [tab, setTab] = useState<string | null>(null);
    const m = data && model(data, env, reload, query, () => goBack(parent));
    const photos = usePhotos(m?.photos);
    const back = () => goBack(parent);
    if (!m)
      return (
        <>
          <Header title="" onBack={back} />
          <div className="m-scroll">{error ? <Failed text={error} onRetry={reload} /> : <Loading />}</div>
        </>
      );
    const current = m.sections.find((s) => s.key === tab) ?? m.sections[0];
    // Смена на компьютере — `#/money/shifts/<номер>`.
    const own = parent === "#/money/cash" ? "#/money/shifts" : parent;
    const share = m.share;
    const editHref = `${BY_PATH.test(own) ? `${own}/${id}?` : `${parent}${parent.includes("?") ? "&" : "?"}id=${id}&`}full=1&edit=1`;
    const items: MoreItem[] = [
      ...(m.actions ?? []).filter((a) => !a.danger),
      ...(share ? [{ icon: "share" as const, label: tr("kit.share"), onClick: () => (typeof share === "string" ? act(env, share, id, "share", reload) : env.show(share)) }] : []),
      ...(m.edit ? [{ icon: "pencil" as const, label: tr("kit.edit"), disabled: m.edit !== true, title: m.edit === true ? undefined : m.edit, onClick: () => go(editHref) }] : []),
      ...(m.actions ?? []).filter((a) => a.danger),
    ];
    return (
      <>
        <Header title={m.title} sub={m.kind} onBack={back}>
          {!m.doc && <IconBtn icon="search" label={tr("kit.search")} onClick={() => go("#/search")} />}
        </Header>
        {m.sections.length > 1 && <Chips label={m.title} items={m.sections.map((s) => ({ key: s.key, label: s.title }))} current={current?.key ?? ""} onPick={setTab} />}
        <div className="m-scroll">
          {error && <Failed text={error} onRetry={reload} />}
          {current === m.sections[0] && m.top}
          <PhotosShown.Provider value={photos}>{current && (current.bare ? current.body : <Block label={current.title}>{current.body}</Block>)}</PhotosShown.Provider>
        </div>
        {items.length > 0 && <Bar doc={m.doc} items={items} />}
      </>
    );
  };
}
