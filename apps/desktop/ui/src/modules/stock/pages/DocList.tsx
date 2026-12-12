import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  DataTable,
  EmptyState,
  ErrorBanner,
  Select,
  Skeleton,
  TextField,
  formatDate,
  formatMoney,
  plural,
  todayIso,
  type Column,
} from "@retail/ui-kit";
import { api, type DocKind, type DocumentSummary } from "../../../api/client";
import { can, errorText, type StockEnv } from "../env";
import { KINDS, STATUS_TEXT, stockHref } from "../kinds";

/** Список документов вида (макеты ReceiptList, Writeoff, RevalueList): поиск, период, статус, «+ Новый». */
export function DocList({ env, kind }: { env: StockEnv; kind: DocKind }) {
  const info = KINDS[kind];
  const [docs, setDocs] = useState<DocumentSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [creating, setCreating] = useState(false);

  // Окружение раздела пересоздаётся при каждой перерисовке — запросы зависят только от сессии.
  const envRef = useRef(env);
  envRef.current = env;
  const session = env.session;
  const load = useCallback(async () => {
    setError(null);
    try {
      setDocs((await api.documents(session, kind)).rows);
    } catch (e) {
      const t = errorText(envRef.current, e, "Не удалось загрузить документы");
      if (t) setError(t);
    }
  }, [session, kind]);

  useEffect(() => {
    void load();
  }, [load]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (docs ?? []).filter(
      (d) =>
        (!status || d.status === status) &&
        (!from || d.doc_date >= from) &&
        (!to || d.doc_date <= to) &&
        (!q || [String(d.number), d.supplier_name ?? "", d.products, d.reasons].some((x) => x.toLowerCase().includes(q))),
    );
  }, [docs, query, status, from, to]);

  const create = async () => {
    setCreating(true);
    setError(null);
    try {
      const d = await api.createDocument(env.session, kind, {
        version: null,
        doc_date: todayIso(),
        supplier_id: null,
        supplier_doc_no: null,
        supplier_doc_date: null,
        reason_id: null,
        comment: null,
        lines: [],
      });
      window.location.hash = stockHref(kind, d.id);
    } catch (e) {
      const t = errorText(env, e, "Не удалось создать документ");
      if (t) setError(t);
    } finally {
      setCreating(false);
    }
  };

  const number: Column<DocumentSummary> = {
    key: "number",
    title: "№",
    sortValue: (d) => d.number,
    render: (d) => (
      <a className="row-link" href={stockHref(kind, d.id)}>
        {d.number}
      </a>
    ),
  };
  const date: Column<DocumentSummary> = { key: "date", title: "Дата", sortValue: (d) => d.doc_date, render: (d) => formatDate(d.doc_date) };
  const qty: Column<DocumentSummary> = { key: "qty", title: "Кол-во", align: "right", sortValue: (d) => d.total_qty, render: (d) => d.total_qty };
  const statusCol: Column<DocumentSummary> = {
    key: "status",
    title: "Статус",
    align: "center",
    sortValue: (d) => d.status,
    render: (d) => <span className={`pill pill--${d.status}`}>{STATUS_TEXT[d.status] ?? d.status}</span>,
  };
  const author: Column<DocumentSummary> = { key: "author", title: "Автор", sortValue: (d) => d.author, render: (d) => d.author };
  const money = (key: string, title: string, get: (d: DocumentSummary) => number | null): Column<DocumentSummary> => ({
    key,
    title,
    align: "right",
    sortValue: (d) => get(d) ?? 0,
    render: (d) => {
      const v = get(d);
      return v === null ? "—" : formatMoney(v);
    },
  });

  const columns: Column<DocumentSummary>[] =
    kind === "receipts"
      ? [
          number,
          date,
          { key: "types", title: "Типы товаров", wrap: true, sortValue: (d) => d.products, render: (d) => d.products || "—" },
          qty,
          money("cost", "Сумма закупа", (d) => d.total_cost),
          money("sale", "В ценах продажи", (d) => d.total_sale),
          {
            key: "labels",
            title: "Этикетки",
            align: "center",
            render: (d) => (d.status !== "posted" ? "—" : d.labels_printed ? "Напечатаны" : "Не напечатаны"),
          },
          statusCol,
        ]
      : kind === "writeoffs"
        ? [
            number,
            date,
            { key: "products", title: "Товары", wrap: true, sortValue: (d) => d.products, render: (d) => d.products || "—" },
            { key: "reasons", title: "Причины", wrap: true, sortValue: (d) => d.reasons, render: (d) => d.reasons || "—" },
            qty,
            money("cost", "Себестоимость", (d) => (d.status === "posted" ? d.total_cost : null)),
            statusCol,
            author,
          ]
        : [
            number,
            date,
            { key: "products", title: "Товары", wrap: true, sortValue: (d) => d.products, render: (d) => d.products || "—" },
            qty,
            money("was", "Было, в ценах продажи", (d) => d.total_sale),
            money("now", "Стало", (d) => d.total_sale_new),
            statusCol,
            author,
          ];

  const filtered = query || status || from || to;
  return (
    <>
      <p className="page__lead">{info.lead}</p>
      <div className="toolbar">
        <div className="toolbar__search">
          <TextField label="Поиск" type="search" placeholder="Номер, поставщик, товар" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <div className="toolbar__filter">
          <TextField label="Период с" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="toolbar__filter">
          <TextField label="по" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <div className="toolbar__filter">
          <Select label="Статус" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Все</option>
            <option value="draft">Черновик</option>
            <option value="posted">Проведён</option>
          </Select>
        </div>
        {can(env, info.draft) && (
          <Button variant="primary" className="toolbar__new" onClick={() => void create()} disabled={creating}>
            + {info.newLabel}
          </Button>
        )}
      </div>
      {error ? (
        <ErrorBanner message={error} onRetry={() => void load()} />
      ) : docs === null ? (
        <div className="uk-card skeleton-rows" aria-busy="true">
          <Skeleton />
          <Skeleton />
          <Skeleton />
        </div>
      ) : docs.length === 0 ? (
        <div className="uk-card">
          <EmptyState
            text={`Документов пока нет. ${can(env, info.draft) ? `Нажмите «+ ${info.newLabel}»` : ""}`.trim()}
          />
        </div>
      ) : shown.length === 0 ? (
        <div className="uk-card">
          <EmptyState
            text="Ничего не найдено"
            action={
              filtered ? (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setQuery("");
                    setStatus("");
                    setFrom("");
                    setTo("");
                  }}
                >
                  Сбросить фильтры
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="uk-card">
          <p className="list-count">
            Найдено: {shown.length} {plural(shown.length, info.forms)}
          </p>
          <DataTable caption={`${info.tab}: документы`} columns={columns} rows={shown} rowKey={(d) => d.id} />
        </div>
      )}
    </>
  );
}
