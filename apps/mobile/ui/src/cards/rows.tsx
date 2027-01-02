import { plural } from "@retail/ui-kit";
import { go } from "../app/nav";
import { tr, trForms } from "../i18n";
import { Block, type FactItem } from "../ui/parts";
import { Row, type RowView } from "../ui/Row";

const PAIRS = trForms("common.pair_forms");
export const pairs = (n: number) => `${n} ${plural(n, PAIRS)}`;
export const dots = (parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join("\u00a0· ");
export const named = (list: [string, string][], key: string) => list.find(([k]) => k === key)?.[1] ?? key;
export const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
export const facts = (items: ([string, string | null | undefined] | null)[]): FactItem[] => items.flatMap((i) => (i && i[1] ? [{ label: i[0], value: i[1] }] : []));

/** Сведения карточки — таблицей из двух столбцов для «Поделиться». */
export const factsTable = (items: FactItem[]) => ({ head: [tr("common.name"), tr("m.main_data")], rows: items.map((i): [string, string] => [i.label, String(i.value)]) });

export function Rows({ rows, empty }: { rows: { key: string; row: RowView; href?: string; onOpen?: () => void }[]; empty: string }) {
  if (!rows.length)
    return (
      <Block>
        <p className="m-note">{empty}</p>
      </Block>
    );
  return (
    <div className="m-rows" data-wrap>
      {rows.map((r) => (
        <Row key={r.key} row={r.row} onOpen={r.onOpen ?? (r.href ? () => go(r.href ?? "") : undefined)} />
      ))}
    </div>
  );
}

