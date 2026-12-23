import { Button, Dialog } from "@retail/ui-kit";
import { tr } from "../../i18n";

const stay = () => undefined;

/** Временный PIN-код — один раз: окно закрывает только «Готово», чтобы код не пропал от Esc или нажатия мимо. */
export function TempPin({ pin, onDone }: { pin: string; onDone: () => void }) {
  return (
    <Dialog title={tr("staff.temporary_pin")} onClose={stay}>
      <output className="uk-dialog__code" aria-label={tr("staff.temporary_pin")}>
        {pin}
      </output>
      <p>{tr("staff.temporary_pin_text")}</p>
      <div className="uk-dialog__actions">
        <Button variant="primary" onClick={onDone}>
          {tr("common.done")}
        </Button>
      </div>
    </Dialog>
  );
}
