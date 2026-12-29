import { useState } from "react";
import { Banner, Button, usePhone } from "@retail/ui-kit";
import { api } from "../../api/client";
import { tr } from "../../i18n";
import { errorText, type StockEnv } from "./env";

/**
 * Документ начат на другом компьютере (ADR-0063, вопрос 129): здесь его только смотрят. «Продолжить здесь» забирает
 * документ на этот компьютер, для этого нужна связь. Действие телефона прямо из списка экрана не показывает: там это
 * окно, а после «Продолжить здесь» начатое действие идёт дальше.
 */
export function Elsewhere({ env, id, name, mayTake, onTaken }: { env: StockEnv; id: string; name: string; mayTake: boolean; onTaken: () => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const [shut, setShut] = useState(false);
  const phone = usePhone();
  const act = phone?.act;
  const take = async () => {
    setBusy(true);
    setFail(null);
    try {
      await api.takeDocument(env.session, id);
      if (act) act.started = false;
      await onTaken();
    } catch (e) {
      setFail(errorText(env, e, tr("elsewhere.failed")));
    } finally {
      setBusy(false);
    }
  };
  if (phone && act) {
    if (shut || act.icon === "share") return null;
    return (
      <phone.Sheet title={tr("elsewhere.title")} onClose={() => setShut(true)}>
        <p data-elsewhere>
          {tr("elsewhere.text", { name })} {mayTake ? tr("elsewhere.hint") : tr("elsewhere.view_only")}
        </p>
        {fail && <Banner kind="error">{fail}</Banner>}
        {mayTake && (
          <Button variant="primary" size="lg" disabled={busy} onClick={() => void take()}>
            {tr("elsewhere.take")}
          </Button>
        )}
      </phone.Sheet>
    );
  }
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
