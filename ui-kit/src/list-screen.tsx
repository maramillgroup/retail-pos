import type { ComponentProps, ReactNode } from "react";
import { Button, EmptyState, ErrorBanner, Skeleton } from "./components";
import { FilterChips, ListToolbar, PageLead } from "./list";
import { notFoundText } from "./codes";
import { tr } from "./i18n";

type Chip = { key: string; label: string; onRemove: () => void };

/**
 * Шаблон экрана-списка (§8.3; решение заказчика к b1.7): описание, строка над таблицей (поиск, «Фильтры», ⚙,
 * «Поделиться», «+» с меню; на узком окне — «⋯»), панель фильтров, таблетки фильтров, строка итогов и «Выбрано»,
 * таблица и все состояния §8.6 — загрузка, пусто, ничего не найдено, ошибка и нет связи. Экран передаёт только
 * содержание: тексты, столбцы, фильтры, права; своего оформления у экрана нет.
 */
export function ListScreen({
  lead,
  toolbar,
  filters,
  chips = [],
  found,
  notice,
  error,
  onRetry,
  offline,
  denied,
  loading: first,
  stale,
  loadingLabel,
  empty,
  filtered,
  emptyText,
  emptyAction,
  onClear,
  children,
  after,
}: {
  /** Описание раздела под вкладками. */
  lead?: ReactNode;
  toolbar: ComponentProps<typeof ListToolbar>;
  /** Открытая панель фильтров. */
  filters?: ReactNode;
  chips?: Chip[];
  /** Строка итогов `FoundLine`: «Всего / Найдено: …», «Выбрано» с действиями; пусто — пока данных нет. */
  found?: ReactNode;
  /** Сообщение над таблицей («Метки отправлены на печать»). */
  notice?: ReactNode;
  error?: string | null;
  onRetry?: () => void;
  /** Нет связи и данных ещё нет; если данные уже загружены — они остаются, плашку показывает каркас (§8.6). */
  offline?: boolean;
  /** Нет права на раздел (§8.6). */
  denied?: boolean;
  loading: boolean;
  /** Данные — ответ на прежние фильтры или поиск: «Пока нет» и «0» по ним не показываются (замечание 493). */
  stale?: boolean;
  /** «Загрузка поставщиков» — для чтения с экрана. */
  loadingLabel: string;
  /** Строк нет (с учётом поиска и фильтров). */
  empty: boolean;
  /** Есть поиск или фильтры: пустой результат — «Ничего не найдено». */
  filtered: boolean;
  /** Пусто без фильтров: «Поставщиков пока нет». */
  emptyText: string;
  emptyAction?: ReactNode;
  /** Сбросить поиск и фильтры («Сбросить фильтры» или «Очистить поиск»). */
  onClear?: () => void;
  /** Таблица. */
  children: ReactNode;
  /** Панели и окна экрана. */
  after?: ReactNode;
}) {
  const loading = first || Boolean(stale && empty && !filtered);
  return (
    <>
      {lead && <PageLead>{lead}</PageLead>}
      <ListToolbar {...toolbar} />
      {filters}
      {/* Без таблеток полосы нет — ни при открытии, ни после снятия последней (замечания 55, 264). */}
      {!error && !denied && chips.length > 0 && <FilterChips chips={chips} />}
      {!error && !denied && !(loading && !first) && found}
      {notice}
      {denied ? (
        <div className="uk-table-wrap">
          <EmptyState text={tr("kit.no_rights")} />
        </div>
      ) : offline && loading ? (
        <div className="uk-table-wrap">
          <EmptyState text={tr("kit.list_offline")} />
        </div>
      ) : error ? (
        <ErrorBanner message={error} onRetry={onRetry} />
      ) : loading ? (
        <div className="uk-table-wrap uk-list-skeleton" aria-busy="true" aria-label={loadingLabel}>
          <Skeleton />
          <Skeleton />
          <Skeleton />
        </div>
      ) : empty ? (
        <div className="uk-table-wrap">
          {filtered ? (
            <EmptyState
              text={notFoundText(toolbar.search, tr("kit.nothing_found_change"))}
              action={
                onClear && (
                  <Button variant="text" onClick={onClear}>
                    {chips.length ? tr("kit.reset_filters") : tr("kit.clear_search")}
                  </Button>
                )
              }
            />
          ) : (
            <EmptyState text={emptyText} action={emptyAction} />
          )}
        </div>
      ) : (
        children
      )}
      {after}
    </>
  );
}
