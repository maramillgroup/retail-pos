import { useCallback, useEffect, useState } from "react";
import { Button, ConfirmDialog, formatDateTime, SettingHint, SettingLine, SettingsGroup } from "@retail/ui-kit";
import { api, type AiLinks } from "../../api/client";
import { useReconnect } from "../../api/link";
import { tr } from "../../i18n";
import { LinkCopy } from "../sales/SignupInvite";

/** «Свой ИИ» (ADR-0130): адрес для Claude и ChatGPT владельца, что подключено и «Отключить». Ведёт сервер учёта. */
export function OwnAi({ session }: { session: string }) {
  const [data, setData] = useState<AiLinks | null>(null);
  const [ask, setAsk] = useState<AiLinks["links"][number] | null>(null);
  const load = useCallback(
    () =>
      api
        .aiLinks(session)
        .then(setData)
        .catch(() => setData({ online: false, url: null, links: [] })),
    [session],
  );
  useEffect(() => void load(), [load]);
  useReconnect(load);
  if (!data) return null;
  return (
    <SettingsGroup title={tr("assistant.own_ai")} hint={tr("assistant.own_ai_hint")}>
      {data.url ? (
        <SettingLine name={tr("assistant.own_ai_connect")} summary={tr("assistant.own_ai_connect_note")}>
          <LinkCopy link={data.url} label={tr("assistant.own_ai_address")} />
          <SettingHint>{tr("assistant.own_ai_step_1")}</SettingHint>
          <SettingHint>{tr("assistant.own_ai_step_2")}</SettingHint>
          <SettingHint>{tr("assistant.own_ai_step_3")}</SettingHint>
          <SettingHint>
            {tr("assistant.own_ai_abroad")} <a href="#/assistant/kb/article/own-ai">{tr("assistant.own_ai_more")}</a>
          </SettingHint>
        </SettingLine>
      ) : (
        <SettingLine name={tr("assistant.own_ai_connect")} summary={tr(data.online ? "assistant.own_ai_off" : "assistant.set_no_link")} />
      )}
      {data.links.map((l) => (
        <SettingLine
          key={l.id}
          name={l.service}
          summary={tr(l.last_used_at ? "assistant.own_ai_used" : "assistant.own_ai_unused", { at: formatDateTime(l.created_at), used: l.last_used_at ? formatDateTime(l.last_used_at) : "" })}
        >
          <div>
            <Button onClick={() => setAsk(l)}>{tr("assistant.own_ai_revoke")}</Button>
          </div>
        </SettingLine>
      ))}
      {ask && (
        <ConfirmDialog
          pin={false}
          title={tr("assistant.own_ai_revoke_ask", { name: ask.service })}
          text={tr("assistant.own_ai_revoke_text")}
          okLabel={tr("assistant.own_ai_revoke")}
          onConfirm={async () => {
            await api.revokeAiLink(session, ask.id);
            setAsk(null);
            await load();
          }}
          onClose={() => setAsk(null)}
        />
      )}
    </SettingsGroup>
  );
}
