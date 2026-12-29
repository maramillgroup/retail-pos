import { useCardSection } from "./card-tabs";
import type { ReactNode } from "react";
import { Skeleton } from "./components";
import { usePhone } from "./phone";
import { tr } from "./i18n";

// Документ по макетам Receipt / ReceiptDone / WriteoffDoc / RevalueDoc.

/**
 * Шапка документа: «Приход № 13» и статус; под ними строка «20.11.2026 · [ПОСТАВЩИК] · 10 пар»;
 * справа «Сохранено · 17:52» и кнопки-значки (Провести, Поделиться, Удалить / Этикетки, Отменить проведение).
 */
export function DocHeader({
  title,
  status,
  meta,
  metaAction,
  comment,
  saved,
  actions,
}: {
  title: string;
  status: ReactNode;
  /** Строка под заголовком — серая во всех документах (ADR-0037 п. 3). */
  meta: ReactNode;
  /** Рядом со строкой — «✎ Изменить шапку» (только приход). */
  metaAction?: ReactNode;
  /** Комментарий документа целиком — под строкой, во всех состояниях документа (замечание 1356). */
  comment?: string | null;
  saved?: string;
  actions: ReactNode;
}) {
  const text = comment?.trim();
  const note = text && <p className="uk-dh__note">{tr("kit.doc_comment", { text })}</p>;
  // На телефоне название — в его шапке, значки — там же: в строке остаётся то, чего в шапке нет.
  if (usePhone())
    return (
      <header className="uk-dh" data-empty={!(status || meta || metaAction || note || saved) || undefined}>
        <h1 className="uk-visually-hidden">{title}</h1>
        <span className="uk-dh__meta">
          {status}
          <span>{meta}</span>
          {metaAction}
        </span>
        {note}
        {saved && <span className="uk-dh__saved">{saved}</span>}
        <div className="uk-dh__actions">{actions}</div>
      </header>
    );
  return (
    <header className="uk-dh">
      <div className="uk-dh__left">
        <div className="uk-dh__title">
          <h1 className="uk-dh__h1">{title}</h1>
          {status}
        </div>
        <span className="uk-dh__meta">
          {meta}
          {metaAction}
        </span>
        {note}
      </div>
      <div className="uk-dh__actions">
        {saved && (
          <span className="uk-dh__saved" role="status">
            {saved}
          </span>
        )}
        {actions}
      </div>
    </header>
  );
}

/** «**Проведён 24.11 в 16:10.** Остатки увеличены, товары в продаже.» (макет ReceiptDone). */
export function DoneBanner({ strong, tone = "ok", children }: { strong: string; tone?: "ok" | "warn"; children: ReactNode }) {
  return (
    <div className={tone === "warn" ? "uk-done uk-done--warn" : "uk-done"} role="status">
      <strong>{strong}</strong>
      {/* Один пробел после заголовка, даже если текст начинается с пробела (замечание 58 к b1.2). */}{" "}
      {typeof children === "string" ? children.trim() : children}
    </div>
  );
}

/** Сомнение распознавания под товаром строки: что проверить и «Проверено» (ADR-0069). */
export function LineDoubt({ text, okLabel, onOk }: { text: string; okLabel: string; onOk?: () => void }) {
  return (
    <span className="uk-doubt">
      <span>{text}</span>
      {onOk && (
        <button
          type="button"
          className="uk-doubt__ok"
          onClick={(e) => {
            e.stopPropagation();
            onOk();
          }}
        >
          {okLabel}
        </button>
      )}
    </span>
  );
}

/** Карточка раздела документа: «Позиции · 4», «История» — заголовок и кнопки справа. */
export function DocSection({ title, tools, label, children }: { title: string; tools?: ReactNode; label: string; children: ReactNode }) {
  if (!useCardSection(label)) return null;
  return (
    <section className="uk-ds" aria-label={label}>
      <div className="uk-ds__head">
        <h2 className="uk-ds__title">{title}</h2>
        {tools && <div className="uk-ds__tools">{tools}</div>}
      </div>
      {children}
    </section>
  );
}

/**
 * Итоги документа справа: «Количество: **10**   Сумма закупа: **152 000 ₸**   Наценка: **75 %**». В документе без
 * строк (`empty`) итогов нет — не «Количество: 0 · Сумма закупа: 0 ₸» (замечание 109).
 */
export function DocTotals({ items, note, empty }: { items: { label: string; value: string }[]; note?: string; empty?: boolean }) {
  if (empty) return null;
  return (
    <section className="uk-dt" aria-label={tr("kit.totals")}>
      {note && <span className="uk-dt__note">{note}</span>}
      {items.map((t) => (
        <span key={t.label} className="uk-dt__item">
          {t.label}: <strong>{t.value}</strong>
        </span>
      ))}
    </section>
  );
}

/** Плитки показателей карточки: подпись, крупное значение, пояснение (макет PromoView). */
export function StatTiles({ label, items }: { label: string; items: { label: string; value: string; note?: string }[] }) {
  return (
    <dl className="uk-stats" aria-label={label}>
      {items.map((t) => (
        <div key={t.label} className="uk-stat">
          <dt>{t.label}</dt>
          <dd>
            <b>{t.value}</b>
            {t.note && <span>{t.note}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Ячейка «Товар»: миниатюра 40 × 40, название, «арт. 3801». `thumb={false}` — без миниатюры и её места («Фото товара» в ⚙ выключено). */
export function ProductCell({ name, article, photo, thumb = true }: { name: string; article: string; photo?: string | null; thumb?: boolean }) {
  return (
    <span className="uk-pc">
      {thumb && (
        <span className="uk-pc__thumb" aria-hidden="true">
          {photo && <img src={photo} alt="" />}
        </span>
      )}
      <span className="uk-pc__text">
        <span className="uk-pc__name">{name}</span>
        <span className="uk-pc__art">{tr("kit.article_abbr")} {article}</span>
      </span>
    </span>
  );
}

/** Загрузка экрана документа или карточки — одна деталь для всех (§8.6). */
export function ScreenLoading({ label }: { label: string }) {
  return (
    <div className="uk-table-wrap uk-list-skeleton" aria-busy="true" aria-label={label}>
      <Skeleton width="40%" />
      <Skeleton />
      <Skeleton />
    </div>
  );
}

/**
 * Шаблон экрана документа (§8.3; решение заказчика к b1.7): шапка со статусом и «Сохранено», главная кнопка и «⋯»
 * (`DocHeader` + `DocActions`), плашки (проведён, отменён, ошибка сохранения, конфликт версий), позиции, итоги,
 * история; окна «Провести», «Отменить проведение», «Удалить» и панели — после. Экран задаёт только содержание.
 */
export function DocumentScreen({
  header,
  banners,
  lines,
  totals,
  history,
  after,
}: {
  header: ReactNode;
  banners?: ReactNode;
  lines: ReactNode;
  totals?: ReactNode;
  history?: ReactNode;
  after?: ReactNode;
}) {
  return (
    <>
      {header}
      {banners}
      {lines}
      {totals}
      {history}
      {after}
    </>
  );
}
