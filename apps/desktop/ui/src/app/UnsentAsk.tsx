import { useEffect, useState } from "react";
import { ConfirmDialog } from "@retail/ui-kit";
import { tr } from "../i18n";
import { setUnsentAsker } from "./unsent";

/** Вопрос «Продолжить без последних правок?» поверх любого окна (ADR-0137). */
export function UnsentAsk() {
  const [ask, setAsk] = useState<{ text: string; answer: (yes: boolean) => void } | null>(null);
  useEffect(() => {
    setUnsentAsker(
      (text) =>
        new Promise((resolve) =>
          setAsk({
            text,
            answer: (yes) => {
              setAsk(null);
              resolve(yes);
            },
          }),
        ),
    );
    return () => setUnsentAsker(null);
  }, []);
  if (!ask) return null;
  return <ConfirmDialog title={tr("unsent.title")} text={ask.text} okLabel={tr("unsent.go_on")} pin={false} danger={false} onConfirm={async () => ask.answer(true)} onClose={() => ask.answer(false)} />;
}
