import { useState, type ReactNode } from "react";
import { Button, FormPanel, PasswordField, SettingLine } from "@retail/ui-kit";
import { api, RequestError } from "../../api/client";
import { useRestoreForm } from "../../app/CreateStore";
import { NewPassword, NO_PASSWORD, type PasswordStep } from "../../app/NewPassword";
import { PASSWORD_MIN, useSignupInfo } from "../../app/ownerEntry";
import { tr } from "../../i18n";
import { note } from "./saveNote";

/** Пароль владельца: нужен, чтобы подключить устройство. Меняет сам владелец, зная старый (ADR-0109, ADR-0118). */
export function OwnerPassword({ session }: { session: string }) {
  const [open, setOpen] = useState<"change" | "restore" | null>(null);
  const done = () => {
    setOpen(null);
    note(tr("settings.password_changed"));
  };
  return (
    <>
      <SettingLine name={tr("settings.owner_password")} summary={tr("settings.owner_password_text")} open={false} onToggle={() => setOpen("change")}>
        <></>
      </SettingLine>
      {open === "change" && <ChangeWindow session={session} onDone={done} onForgot={() => setOpen("restore")} onClose={() => setOpen(null)} />}
      {open === "restore" && <RestoreWindow onDone={done} onClose={() => setOpen(null)} />}
    </>
  );
}

function ChangeWindow({ session, onDone, onForgot, onClose }: { session: string; onDone: () => void; onForgot: () => void; onClose: () => void }) {
  const { mail } = useSignupInfo();
  const [v, setV] = useState(NO_PASSWORD);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ at: PasswordStep; text: string } | null>(null);
  const save = async () => {
    if (busy) return;
    if (!v.first) return setProblem({ at: "first", text: tr("settings.enter_old_password") });
    if (v.next.length < PASSWORD_MIN) return setProblem({ at: "next", text: tr("app.password_short") });
    if (v.next !== v.again) return setProblem({ at: "again", text: tr("settings.password_differs") });
    setBusy(true);
    try {
      await api.changePassword(session, v.first, v.next);
      onDone();
    } catch (err) {
      setProblem({ at: "first", text: err instanceof RequestError ? err.message : tr("common.save_failed") });
      setBusy(false);
    }
  };
  return (
    <FormPanel place="window" title={tr("settings.owner_password")} onClose={onClose} primary={{ label: busy ? tr("app.saving") : tr("kit.save"), disabled: busy, onClick: () => void save() }}>
      <PasswordForm onSubmit={() => void save()}>
        <NewPassword
          step={tr("app.step_old")}
          first={(p) => <PasswordField {...p} label={tr("settings.password_current")} autoComplete="current-password" error={problem?.at === "first" ? problem.text : null} />}
          value={v}
          onChange={(x) => {
            setProblem(null);
            setV(x);
          }}
          problem={problem}
        />
        {mail && (
          <Button variant="text" onClick={onForgot}>
            {tr("app.forgot_password")}
          </Button>
        )}
      </PasswordForm>
    </FormPanel>
  );
}

/** Старый пароль забыт: код приходит на e-mail владельца. */
function RestoreWindow({ onDone, onClose }: { onDone: () => void; onClose: () => void }) {
  const { s, body, submit, text, lead } = useRestoreForm(onDone);
  return (
    <FormPanel place="window" title={tr("app.restore_password")} subtitle={lead} error={s.error} onClose={onClose} primary={{ label: s.busy ? tr("app.wait") : text, disabled: s.busy, onClick: submit }}>
      <PasswordForm onSubmit={submit}>{body}</PasswordForm>
    </FormPanel>
  );
}

/** Enter в поле сохраняет — как кнопка внизу окна. */
function PasswordForm({ onSubmit, children }: { onSubmit: () => void; children: ReactNode }) {
  return (
    <form
      className="uk-newpass"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      {children}
      <input type="submit" hidden />
    </form>
  );
}
