import { tr } from "../../i18n";

/** Кто ещё сейчас меняет документ: «Также работают: Татьяна А. («Windows»)» (ADR-0137). Не предупреждение — справка. */
export function AlsoHere({ others }: { others?: string[] }) {
  if (!others?.length) return null;
  return (
    <p className="uk-text-soft" data-also-here>
      {tr("doc.also_here", { names: others.join(", ") })}
    </p>
  );
}
