import { useState } from "react";
import { Banner, Button } from "@retail/ui-kit";
import { api } from "../../api/client";
import { tr } from "../../i18n";
import { errorText, type StockEnv } from "./env";

/**
 * Документ начат на другом компьютере (ADR-0063, вопрос 129): здесь его только смотрят. «Продолжить здесь» забирает
 * документ на этот компьютер, для этого нужна связь.
 */
export function Elsewhere({ env, id, name, mayTake, onTaken }: { env: StockEnv; id: string; name: string; mayTake: boolean; onTaken: () => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const take = async () => {
    setBusy(true);
    setFail(null);
    try {
      await api.takeDocument(env.session, id);
      await onTaken();
    } catch (e) {
      setFail(errorText(env, e, tr("elsewhere.failed")));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Banner
        kind="info"
        action={
          mayTake ? (
            <Button variant="secondary" disabled={busy} onClick={() => void take()}>
              {tr("elsewhere.take")}
            </Button>
          ) : undefined
        }
      >
        {tr("elsewhere.text", { name })} {mayTake ? tr("elsewhere.hint") : tr("elsewhere.view_only")}
      </Banner>
      {fail && <Banner kind="error">{fail}</Banner>}
    </>
  );
}
