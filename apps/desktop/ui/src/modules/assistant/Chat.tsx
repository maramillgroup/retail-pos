import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  ChatAnswer,
  ChatDay,
  ChatDoc,
  ChatFeed,
  ChatFoot,
  ChatFrame,
  ChatHello,
  ChatRate,
  ChatSources,
  ChatUser,
  Composer,
  ConfirmDialog,
  Dialog,
  ErrorBanner,
  Banner,
  MoreMenu,
  PageLead,
  PhotoViewer,
  Pill,
  RichText,
  ScreenLoading,
  TextField,
  type ChatFile,
  type ChatRow,
} from "@retail/ui-kit";
import { api, RequestError, type AiDialogRow, type AiDialogView, type AiFile, type AiMessageView, type AssistantState } from "../../api/client";
import { replaceHash } from "../../app/nav";
import { saveAttachment, useAttachments, useFileTiles } from "./attach";
import { CHAT_HASH, TICKETS_HASH, cardHref, chatHref, handOver, sourceHref, takeHanded } from "./links";
import { useVoice } from "./voice";
import { tr } from "../../i18n";

const pad = (x: number) => String(x).padStart(2, "0");
const dayOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const daysAgo = (iso: string, now = new Date()) => Math.round((dayOf(now) - dayOf(new Date(iso))) / 86_400_000);

/** «Сегодня, 15:02», «Вчера, 18:44», «23.11, 17:05». */
export function messageTime(iso: string, now = new Date()): string {
  const at = new Date(iso);
  const days = daysAgo(iso, now);
  const day = days <= 0 ? tr("kit.today") : days === 1 ? tr("kit.yesterday") : `${pad(at.getDate())}.${pad(at.getMonth() + 1)}`;
  return `${day}, ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** Закреплённые — первыми, остальные — «Сегодня · Вчера · Ранее». */
export function chatRows(list: AiDialogRow[], now = new Date()): ChatRow[] {
  const group = (d: AiDialogRow) => {
    const days = daysAgo(d.at, now);
    return d.pinned ? tr("assistant.pinned") : days <= 0 ? tr("kit.today") : days === 1 ? tr("kit.yesterday") : tr("notify.earlier");
  };
  return list.map((d) => ({ key: d.id, label: d.title, sub: d.author ?? undefined, href: chatHref(d.id), group: group(d) }));
}

/** Переписка для обращения: последний вопрос и ответ — сотрудник проверит текст перед отправкой. */
function forHuman(messages: AiMessageView[], at: number): string {
  const answer = messages[at];
  const question = messages.slice(0, at).reverse().find((m) => m.role === "user");
  return tr("assistant.human_text", { question: question?.text ?? "", answer: (answer?.text ?? "").slice(0, 1500) });
}

/**
 * «Помощник › Чат» (макеты AssistChat, AssistDialog, AssistNew). Ответ готовит сервер: пока он думает, экран
 * спрашивает диалог раз в секунду — можно уйти и вернуться. Документы Помощник не проводит, только готовит черновики.
 */
export function Chat({ session, id, human, onLock }: { session: string; id: string | null; human: boolean; onLock: (reason: string | null) => void }) {
  const [state, setState] = useState<AssistantState | null>(null);
  const [rows, setRows] = useState<AiDialogRow[]>([]);
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState<AiDialogView | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [lost, setLost] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<"rename" | "delete" | null>(null);
  const [tick, setTick] = useState(0);
  const fail = useCallback(
    (e: unknown) => {
      if (e instanceof RequestError && e.status === 401) return onLock(null);
      setError(e instanceof Error ? e.message : tr("assistant.failed"));
    },
    [onLock],
  );
  const files = useAttachments(session, setError);
  const voice = useVoice(session, (said) => setText((t) => (t.trim() ? `${t.trimEnd()} ${said}` : said)), setError);
  const open = dialog && dialog.id === id ? dialog : null;
  const last = open?.messages[open.messages.length - 1];
  const waiting = last?.state === "pending";

  useEffect(() => {
    const t = takeHanded("chat");
    if (t) setText(t);
  }, []);

  // Состояние Помощника: после каждого ответа меняются счётчики, без связи — проверяем, не вернулась ли.
  const offline = state?.offline ?? false;
  useEffect(() => {
    let live = true;
    const load = () => void api.assistant(session).then((s) => live && setState(s)).catch((e: unknown) => live && fail(e));
    load();
    const t = offline ? window.setInterval(load, 15_000) : undefined;
    return () => {
      live = false;
      window.clearInterval(t);
    };
  }, [session, waiting, offline, fail]);

  useEffect(() => {
    let live = true;
    const t = window.setTimeout(() => void api.aiDialogs(session, search.trim()).then((r) => live && setRows(r)).catch((e: unknown) => live && fail(e)), search ? 250 : 0);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [session, search, id, waiting, tick, fail]);

  useEffect(() => {
    if (!id) return;
    let live = true;
    setLost(null);
    api
      .aiDialog(session, id)
      .then((d) => live && setDialog(d))
      .catch((e: unknown) => {
        if (!live) return;
        // Диалога нет: удалён или закрыт правами — начало чата.
        if (e instanceof RequestError && e.status === 404) return replaceHash(CHAT_HASH);
        if (e instanceof RequestError && e.status === 401) return onLock(null);
        setLost(e instanceof Error ? e.message : tr("assistant.failed"));
      });
    return () => {
      live = false;
    };
  }, [session, id, tick, onLock]);

  // Ответ готовится — спрашиваем раз в секунду; обрыв связи с сервером программы не прерывает ожидания.
  useEffect(() => {
    if (!waiting || !id) return;
    let live = true;
    const t = window.setInterval(() => void api.aiDialog(session, id).then((d) => live && setDialog(d)).catch(() => undefined), 1000);
    return () => {
      live = false;
      window.clearInterval(t);
    };
  }, [session, id, waiting]);

  const send = async (words: string, attached: AiFile[]) => {
    if (busy) return;
    if (!ready) return setError(tr("assistant.not_ready"));
    setBusy(true);
    setError(null);
    try {
      const target = open?.id ?? (await api.newAiDialog(session, "chat")).id;
      setDialog(await api.askAssistant(session, target, { text: words, files: attached }));
      setText("");
      files.clear();
      if (target !== id) window.location.hash = chatHref(target);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const receipt = async () => {
    try {
      window.location.hash = chatHref((await api.newAiDialog(session, "receipt")).id);
    } catch (e) {
      fail(e);
    }
  };
  // Фото накладной — тем же полем, что и остальные вложения.
  const photo = useRef<HTMLInputElement>(null);

  const list = useMemo(() => chatRows(rows), [rows]);
  const mine = open?.mine ?? true;
  const ready = state?.ready ?? true;
  const over = state?.month_over || (state?.limit_today !== null && state !== null && state.used_today >= (state.limit_today ?? Infinity));
  const canSend = (text.trim() !== "" || files.files.length > 0) && !files.loading && !waiting && ready;
  const notice = !state
    ? null
    : state.offline
      ? tr("assistant.offline")
      : state.month_over
        ? tr("assistant.month_over")
        : !state.ready
          ? tr("assistant.not_ready")
          : over
            ? tr("assistant.day_over", { limit: state.limit_today ?? 0 })
            : null;

  return (
    <>
      <PageLead>{tr("assistant.lead")}</PageLead>
      {notice && <Banner kind="info">{notice}</Banner>}
      <ChatFrame
        rows={list}
        current={id}
        title={open?.title ?? tr("kit.new_dialog")}
        search={search}
        onSearch={setSearch}
        onNew={() => {
          window.location.hash = CHAT_HASH;
        }}
        note={tr("assistant.who_sees")}
        actions={
          open?.mine && (
            <MoreMenu
              items={[
                {
                  icon: "tag",
                  label: open.pinned ? tr("assistant.unpin") : tr("assistant.pin"),
                  onClick: () => void api.editAiDialog(session, open.id, { title: null, pinned: !open.pinned }).then(() => setTick((n) => n + 1)).catch(fail),
                },
                { icon: "pencil", label: tr("assistant.rename"), onClick: () => setAsk("rename") },
                { icon: "trash", label: tr("common.delete"), danger: true, onClick: () => setAsk("delete") },
              ]}
            />
          )
        }
      >
        {id && lost ? (
          <ErrorBanner message={lost} onRetry={() => setTick((n) => n + 1)} />
        ) : id && !open ? (
          <ScreenLoading label={tr("assistant.dialog_loading")} />
        ) : open ? (
          <ChatFeed key={open.id} tail={`${open.messages.length}${last?.state ?? ""}`}>
            {open.kind === "receipt" && (
              <ChatAnswer>
                <RichText text={tr("assistant.receipt_hello")} />
                {open.messages.length === 0 && open.mine && (
                  <Pill onClick={() => photo.current?.click()} disabled={!ready}>
                    {tr("assistant.pick_photo")}
                  </Pill>
                )}
              </ChatAnswer>
            )}
            {open.messages.map((m, i) => (
              <Message
                key={m.id}
                session={session}
                message={m}
                day={i === 0 || daysAgo(m.at) !== daysAgo(open.messages[i - 1]?.at ?? m.at) ? messageTime(m.at) : null}
                // Варианты ответа — только у последнего сообщения: на прошлый вопрос уже ответили.
                onPick={i === open.messages.length - 1 && open.mine && ready ? (o) => void send(o, []) : undefined}
                onHuman={
                  human && open.mine
                    ? () => {
                        handOver("ticket", forHuman(open.messages, i));
                        window.location.hash = TICKETS_HASH;
                      }
                    : undefined
                }
                onRated={(rating) => setDialog((d) => d && { ...d, messages: d.messages.map((x) => (x.id === m.id ? { ...x, rating } : x)) })}
                onError={fail}
              />
            ))}
          </ChatFeed>
        ) : (
          <ChatHello
            title={state?.first_name ? tr("assistant.hello", { name: state.first_name }) : tr("assistant.hello_plain")}
            sub={tr("assistant.hello_sub")}
            tiles={[
              ...(state?.can_receipt ? [{ icon: "photo" as const, title: tr("assistant.tile_receipt"), text: tr("assistant.tile_receipt_text"), onClick: () => void receipt() }] : []),
              { icon: "analytics", title: tr("assistant.tile_slow"), text: tr("assistant.tile_slow_text"), onClick: () => void send(tr("assistant.tile_slow"), []) },
              { icon: "stock", title: tr("assistant.tile_sizes"), text: tr("assistant.tile_sizes_text"), onClick: () => void send(tr("assistant.tile_sizes"), []) },
              { icon: "undo", title: tr("assistant.tile_return"), text: tr("assistant.tile_return_text"), onClick: () => void send(tr("assistant.tile_return"), []) },
            ]}
          />
        )}
        {error && <ErrorBanner message={error} />}
        {mine ? (
          <ChatFoot note={tr("assistant.foot")}>
            <input
              ref={photo}
              type="file"
              accept="image/*"
              multiple
              aria-label={tr("assistant.pick_photo")}
              className="uk-visually-hidden"
              onChange={(e) => {
                files.add([...(e.target.files ?? [])]);
                e.target.value = "";
              }}
            />
            <Composer
              label={tr("assistant.message")}
              placeholder={open?.kind === "receipt" ? tr("assistant.receipt_placeholder") : tr("assistant.placeholder")}
              value={text}
              onChange={setText}
              onSend={() => void send(text.trim(), files.files)}
              files={files.tiles}
              onFiles={files.add}
              onRemoveFile={files.remove}
              accept="application/pdf"
              voice={state?.speech ? voice : undefined}
              busy={busy}
              canSend={canSend}
              hint={files.loading ? tr("assistant.file_loading") : undefined}
            />
          </ChatFoot>
        ) : (
          <ChatFoot note={tr("assistant.foreign", { name: open?.author ?? "" })}>{null}</ChatFoot>
        )}
      </ChatFrame>
      {ask === "rename" && open && (
        <Rename
          title={open.title}
          onClose={() => setAsk(null)}
          onSave={(title) =>
            void api
              .editAiDialog(session, open.id, { title, pinned: null })
              .then(() => {
                setAsk(null);
                setTick((n) => n + 1);
              })
              .catch(fail)
          }
        />
      )}
      {ask === "delete" && open && (
        <ConfirmDialog
          title={tr("assistant.delete_question")}
          text={tr("assistant.delete_text")}
          okLabel={tr("common.delete")}
          pin={false}
          onConfirm={async () => {
            await api.deleteAiDialog(session, open.id);
            setAsk(null);
            replaceHash(CHAT_HASH);
          }}
          onClose={() => setAsk(null)}
        />
      )}
    </>
  );
}

function Message({
  session,
  message: m,
  day,
  onPick,
  onHuman,
  onRated,
  onError,
}: {
  session: string;
  message: AiMessageView;
  day: string | null;
  onPick?: (option: string) => void;
  onHuman?: () => void;
  onRated: (rating: number | null) => void;
  onError: (e: unknown) => void;
}) {
  const tiles = useFileTiles(session, m.files);
  const viewer = useViewer(session, m.files, tiles, onError);
  return (
    <>
      {day && <ChatDay>{day}</ChatDay>}
      {m.role === "user" ? (
        <ChatUser text={m.text} files={tiles} onOpen={viewer.open} />
      ) : (
        <ChatAnswer waiting={m.state === "pending" ? tr("assistant.thinking") : undefined} failed={m.state === "failed"}>
          <RichText text={m.text} />
          {m.cards.map((c) => (
            <ChatDoc key={c.id} title={c.title} details={c.details.join(" · ")} href={cardHref(c.kind, c.id)} />
          ))}
          {m.sources.length > 0 && <ChatSources items={m.sources.map((s) => ({ title: s.title, href: sourceHref(s) }))} />}
          {onPick && m.options.length > 0 && (
            <div className="uk-chat__opts">
              {m.options.map((o) => (
                <Pill key={o} onClick={() => onPick(o)}>
                  {o}
                </Pill>
              ))}
            </div>
          )}
          <ChatRate
            value={m.rating}
            onRate={(v) => {
              onRated(v);
              api.rateAnswer(session, m.id, v).catch(onError);
            }}
            onHuman={onHuman}
          />
        </ChatAnswer>
      )}
      {viewer.box}
    </>
  );
}

/** Нажатие на вложение: фото — крупно, документ — в «Сохранить». */
export function useViewer(session: string, files: AiFile[], tiles: ChatFile[], onError: (e: unknown) => void) {
  const [at, setAt] = useState<number | null>(null);
  const photos = tiles.filter((t) => t.image);
  return {
    open: (key: string) => {
      const f = files.find((x) => x.id === key);
      const n = photos.findIndex((p) => p.key === key);
      if (n >= 0) setAt(n);
      else if (f) saveAttachment(session, f).catch(onError);
    },
    box: at !== null && <PhotoViewer urls={photos.map((p) => p.url)} start={at} title={photos[at]?.name ?? ""} onClose={() => setAt(null)} />,
  };
}

function Rename({ title, onSave, onClose }: { title: string; onSave: (title: string) => void; onClose: () => void }) {
  const [value, setValue] = useState(title);
  return (
    <Dialog title={tr("assistant.rename")} onClose={onClose}>
      <TextField label={tr("assistant.dialog_title")} value={value} maxLength={120} onChange={(e) => setValue(e.target.value)} />
      <div className="uk-dialog__actions">
        <Button variant="secondary" size="lg" onClick={onClose}>
          {tr("kit.cancel")}
        </Button>
        <Button variant="primary" size="lg" disabled={!value.trim()} onClick={() => onSave(value.trim())}>
          {tr("kit.save")}
        </Button>
      </div>
    </Dialog>
  );
}
