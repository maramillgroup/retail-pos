import { PrintExport, type LabelSource, type PrintForm, type PrintTable } from "@desktop/modules/print/PrintExport";
import { useEnv } from "../app/env";
import { useBackLayer } from "../app/nav";
import { tr } from "../i18n";
import type { RowView } from "../ui/Row";

export interface PrintJob {
  title: string;
  sub?: string;
  rows: RowView[];
  /** Таблица своими столбцами; без неё — название, сведения, отметка и сумма. */
  table?: PrintTable;
  labels?: LabelSource;
  /** Свои печатные формы списка — после таблицы строк. */
  forms?: PrintForm[];
  /** Список целиком, а не отмеченные строки. */
  whole?: boolean;
}

/** Печать и отправка файлом: то же окно форм и этикеток, что в программе для компьютера. */
export function PrintRows({ job, onClose }: { job: PrintJob; onClose: () => void }) {
  const env = useEnv();
  useBackLayer(onClose);
  const table: PrintForm = {
    key: "table",
    title: tr(job.whole ? "print.table_screen" : job.table ? "print.table_selected" : "m.main_data"),
    name: job.title,
    heading: job.title,
    subtitle: job.sub ?? env.me.store_name,
    stamp: true,
    table: job.table ?? { head: [tr("common.name"), tr("m.main_data"), tr("kit.status"), tr("kit.sum")], rows: job.rows.map((r) => [r.title, r.sub ?? "", r.tag?.text ?? "", r.value ?? ""]) },
    fileName: job.title,
  };
  return <PrintExport session={env.session} storeName={env.me.store_name} title={job.title} subtitle={job.sub ?? ""} forms={job.rows.length || job.table ? [table, ...(job.forms ?? [])] : (job.forms ?? [])} labels={job.labels} onError={env.toast} onClose={onClose} />;
}
