import { useState, type ComponentProps, type ReactNode } from "react";
import { EmptyState, ErrorBanner, Skeleton } from "./components";
import { FilterChips, ListToolbar, PageLead } from "./list";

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
  loading,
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
  loading: boolean;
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
  // Таблетки уже были на экране — после удаления последней место остаётся, таблица не прыгает (замечание 10 к b1.1).
  const [hadChips, setHadChips] = useState(chips.length > 0);
  if (chips.length > 0 && !hadChips) setHadChips(true);
  return (
    <>
      {lead && <PageLead>{lead}</PageLead>}
      <ListToolbar {...toolbar} />
      {filters}
      {/* Открыли без фильтров — пустой полосы между поиском и итогами нет (замечание 55 к b1.6). */}
      {(chips.length > 0 || hadChips) && <FilterChips chips={chips} />}
      {!error && found}
      {notice}
      {error ? (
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
              text="Ничего не найдено. Измените поиск или фильтры"
              action={
                onClear && (
                  <button type="button" className="uk-fp__reset" onClick={onClear}>
                    {chips.length ? "Сбросить фильтры" : "Очистить поиск"}
                  </button>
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
