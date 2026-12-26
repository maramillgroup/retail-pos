import { CardTabs } from "./card-tabs";
import type { ReactNode } from "react";
import { Icon } from "./icons";
import { tr } from "./i18n";

/** Фото карточки: главное крупно, под ним миниатюры и «+» (до `max`). */
export type CardPhotos = {
  /** Адреса загруженных фото; `null` — ещё грузится. */
  urls: (string | null)[];
  alt: string;
  current: number;
  onPick: (i: number) => void;
  /** «+» — добавить фото (нет — кнопки нет). */
  onAdd?: () => void;
  max?: number;
};

/**
 * Шаблон экрана-карточки (§8.3, §8.5; решение заказчика к b1.7): шапка с названием, статусом и кнопками с подписями
 * и «⋯» (`DocHeader` + `DocActions`), фото, поля «подпись — значение» в 3 колонки (2 — на 960, 1 — на узком окне),
 * описание, затем таблицы и история (`DocSection`). Экран передаёт только содержание.
 */
export function CardScreen({
  header,
  banners,
  photos,
  fields,
  description,
  children,
  after,
}: {
  header: ReactNode;
  /** Сообщения под шапкой. */
  banners?: ReactNode;
  photos?: CardPhotos;
  fields: [string, ReactNode][];
  description?: string | null;
  /** Таблицы и история. */
  children?: ReactNode;
  /** Панели, окна и сообщения экрана. */
  after?: ReactNode;
}) {
  return (
    <>
      <CardTabs
        head={
          <>
            <div className="uk-card-head">{header}</div>
            {banners}
          </>
        }
        main={
          <section className={photos ? "uk-card-scr" : "uk-card-scr uk-card-scr--nophoto"} aria-label={photos ? tr("kit.photo_and_data") : tr("kit.data")}>
            {photos && <CardPhotoBlock {...photos} />}
            <Fields fields={fields} />
            {description && (
              <div className="uk-card-scr__desc">
                <span>{tr("kit.description")}</span>
                <p>{description}</p>
              </div>
            )}
          </section>
        }
      >
        {children}
      </CardTabs>
      {after}
    </>
  );
}

function CardPhotoBlock({ urls, alt, current, onPick, onAdd, max = 4 }: CardPhotos) {
  const src = urls[current];
  return (
    <div className="uk-card-scr__photos">
      <div className="uk-card-scr__main" aria-label={tr("kit.main_photo")}>
        {src ? <img src={src} alt={alt} /> : <Icon name="photo" size={32} strokeWidth={1.5} />}
      </div>
      {(urls.length > 1 || onAdd) && (
        <div className="uk-card-scr__thumbs">
          {urls.map((u, i) => (
            <button key={i} type="button" className={i === current ? "uk-card-scr__thumb uk-card-scr__thumb--on" : "uk-card-scr__thumb"} aria-label={tr("kit.photo_no", { i: i + 1 })} onClick={() => onPick(i)}>
              {u && <img src={u} alt="" />}
            </button>
          ))}
          {onAdd && urls.length < max && (
            <button type="button" className="uk-card-scr__thumb uk-card-scr__add" aria-label={tr("kit.add_photo")} onClick={onAdd}>
              +
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Кнопка под таблицей: «Показать всю историю · 42 ›». */
export function MoreButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" className="uk-more" onClick={onClick}>
      {children}
    </button>
  );
}

/** Пустые поля не занимают места: их названия — одной строкой под заполненными. */
function Fields({ fields }: { fields: [string, ReactNode][] }) {
  const empty = fields.filter(([, v]) => v === "—").map(([k]) => k);
  return (
    <div className="uk-card-scr__facts">
    <dl className="uk-card-scr__fields">
      {fields.filter(([, v]) => v !== "—").map(([k, v]) => (
        <div key={k} className="uk-card-scr__field">
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
    {empty.length > 0 && <p className="uk-card-scr__empty">{tr("kit.not_filled")}: {empty.map((k) => (/^(\p{Lu}{2}|[A-Z])/u.test(k) ? k : k.charAt(0).toLowerCase() + k.slice(1))).join(", ")}</p>}
    </div>
  );
}

/** Те же поля «подпись — значение» внутри раздела карточки: «Личные данные», «Вход в программу»; `note` — строка под ними. */
export function CardFields({ fields, note }: { fields: [string, ReactNode][]; note?: string }) {
  return (
    <div className="uk-card-flds">
      <Fields fields={fields} />
      {note && <p className="uk-card-flds__note">{note}</p>}
    </div>
  );
}
