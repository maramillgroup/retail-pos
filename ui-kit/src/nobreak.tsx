/** «№ 3», «Z-отчёт» не разрываются концом строки (замечание 1120). Сам текст прежний: его ищут и копируют. */
export function NoBreak({ text }: { text: string }) {
  const parts = text.split(/(№ [^\s?»]+[?»]?|Z-\p{L}+)/u);
  return parts.length === 1 ? <>{text}</> : <>{parts.map((p, i) => (i % 2 ? <span key={i} className="uk-nobr">{p}</span> : p))}</>;
}
