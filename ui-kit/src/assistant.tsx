import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent, type ReactNode } from "react";
import { Button, IconButton } from "./components";
import { Icon, type IconName } from "./icons";
import { DocStatus } from "./list";
import { tr } from "./i18n";

/**
 * Раздел «Помощник» (ТЗ §9.8; макеты AssistChat, AssistDialog, AssistNew, Knowledge, Tickets): чат, статья базы
 * знаний, переписка обращения. Данных и запросов здесь нет.
 */

// ——— Текст ответа и статьи ———

/** Ссылки — только внутри программы (`#/…`) и на https: текст пишет ИИ или сотрудник. */
const safeHref = (h: string) => /^(#\/|https:\/\/)/.test(h);

/** **жирный**, `код`, [текст](ссылка); остальное — как написано. */
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(/\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)/g)) {
    out.push(text.slice(at, m.index));
    at = m.index + m[0].length;
    if (m[1] !== undefined) out.push(<b key={m.index}>{m[1]}</b>);
    else if (m[2] !== undefined) out.push(<code key={m.index}>{m[2]}</code>);
    else if (m[4] && safeHref(m[4]))
      out.push(
        <a key={m.index} href={m[4]} {...(m[4].startsWith("#") ? {} : { target: "_blank", rel: "noreferrer" })}>
          {m[3]}
        </a>,
      );
    else out.push(m[3]);
  }
  out.push(text.slice(at));
  return out;
}

const cells = (row: string) =>
  row
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((c) => c.trim());

/** Размеченный текст: абзацы, подзаголовки, списки, шаги, таблицы. HTML не разбирается — выводится как текст. */
export function RichText({ text }: { text: string }) {
  const lines = text.replace(/\r/g, "").split("\n");
  const out: ReactNode[] = [];
  let i = 0;
  const take = (re: RegExp) => {
    const got: string[] = [];
    for (; i < lines.length && re.test(lines[i] ?? ""); i++) got.push((lines[i] ?? "").replace(re, ""));
    return got;
  };
  while (i < lines.length) {
    const line = lines[i] ?? "";
    const key = i;
    if (!line.trim()) i++;
    else if (/^#{1,4}\s/.test(line)) {
      out.push(<h3 key={key}>{inline(line.replace(/^#+\s+/, ""))}</h3>);
      i++;
    } else if (/^\s*[-•*]\s+/.test(line)) {
      out.push(
        <ul key={key}>
          {take(/^\s*[-•*]\s+/).map((x, n) => (
            <li key={n}>{inline(x)}</li>
          ))}
        </ul>,
      );
    } else if (/^\s*\d+[.)]\s+/.test(line)) {
      // Шаги, разделённые текстом, продолжают счёт с написанного номера.
      const start = Number(/\d+/.exec(line)?.[0] ?? 1);
      out.push(
        <ol key={key} start={start}>
          {take(/^\s*\d+[.)]\s+/).map((x, n) => (
            <li key={n}>{inline(x)}</li>
          ))}
        </ol>,
      );
    } else if (/^\s*\|/.test(line) && /^\s*\|[\s:|-]+$/.test(lines[i + 1] ?? "")) {
      const head = cells(line);
      i += 2;
      const rows: string[][] = [];
      for (; i < lines.length && /^\s*\|/.test(lines[i] ?? ""); i++) rows.push(cells(lines[i] ?? ""));
      out.push(
        <div key={key} className="uk-rich__table">
          <table>
            <thead>
              <tr>
                {head.map((h, n) => (
                  <th key={n}>{inline(h)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, n) => (
                <tr key={n}>
                  {head.map((_, c) => (
                    <td key={c}>{inline(r[c] ?? "")}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
    } else {
      const par: string[] = [];
      for (; i < lines.length && lines[i]?.trim() && (par.length === 0 || !/^(#{1,4}\s|\s*[-•*]\s+|\s*\d+[.)]\s+|\s*\|)/.test(lines[i] ?? "")); i++) par.push(lines[i] ?? "");
      out.push(
        <p key={key}>
          {par.map((x, n) => (
            <Fragment key={n}>
              {n > 0 && <br />}
              {inline(x)}
            </Fragment>
          ))}
        </p>,
      );
    }
  }
  return <div className="uk-rich">{out}</div>;
}

// ——— Чат ———

export interface ChatRow {
  key: string;
  label: string;
  /** Чужой диалог — имя сотрудника. */
  sub?: string;
  href: string;
  group: string;
}

/** Окно чата: список диалогов слева и беседа; на узком окне список открывается кнопкой «Диалоги». */
export function ChatFrame({
  rows,
  current,
  title,
  search,
  onSearch,
  onNew,
  note,
  actions,
  children,
}: {
  rows: ChatRow[];
  current: string | null;
  title: string;
  search: string;
  onSearch: (q: string) => void;
  onNew: () => void;
  note: string;
  /** «⋯» открытого диалога. */
  actions?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  // Выбрали диалог — список на узком окне закрывается.
  useEffect(() => setOpen(false), [current]);
  const groups = [...new Set(rows.map((r) => r.group))];
  return (
    <section className="uk-chat">
      <aside className="uk-chat__list" data-open={open || undefined} aria-label={tr("kit.dialogs")}>
        <div className="uk-chat__close">
          <b>{tr("kit.dialogs")}</b>
          <IconButton label={tr("kit.close_dialogs")} onClick={() => setOpen(false)}>
            <Icon name="close" size={18} strokeWidth={2} />
          </IconButton>
        </div>
        <Button
          variant="primary"
          block
          onClick={() => {
            setOpen(false);
            onNew();
          }}
        >
          + {tr("kit.new_dialog")}
        </Button>
        <input type="search" className="uk-input" aria-label={tr("kit.search_dialogs")} placeholder={tr("kit.search_dialogs")} value={search} onChange={(e) => onSearch(e.target.value)} />
        <nav className="uk-chat__rows">
          {groups.map((g) => (
            <Fragment key={g}>
              <span className="uk-chat__group">{g}</span>
              {rows
                .filter((r) => r.group === g)
                .map((r) => (
                  <a key={r.key} href={r.href} className="uk-chat__row" aria-current={r.key === current ? "page" : undefined} title={r.label}>
                    <span>{r.label}</span>
                    {r.sub && <small>{r.sub}</small>}
                  </a>
                ))}
            </Fragment>
          ))}
          {rows.length === 0 && search && <span className="uk-chat__none">{tr("kit.nothing_found")}</span>}
        </nav>
        <span className="uk-chat__note">{note}</span>
      </aside>
      <div className="uk-chat__main">
        <div className="uk-chat__bar" data-title={current ? "true" : undefined}>
          <span className="uk-chat__open">
            <Button variant="secondary" onClick={() => setOpen(true)} aria-expanded={open}>
              {tr("kit.dialogs")}
            </Button>
          </span>
          <b className="uk-chat__title">{title}</b>
          {actions}
        </div>
        {children}
      </div>
    </section>
  );
}

/** Начало чата: приветствие и плитки «с чего начать» (макет AssistChat). */
export function ChatHello({ title, sub, tiles }: { title: string; sub: string; tiles: { icon: IconName; title: string; text: string; onClick: () => void }[] }) {
  return (
    <div className="uk-chat__hello">
      <span className="uk-chat__spark">
        <Icon name="assistant" size={28} />
      </span>
      <h2>{title}</h2>
      <p>{sub}</p>
      <div className="uk-chat__tiles">
        {tiles.map((t) => (
          <button key={t.title} type="button" className="uk-chat__tile" onClick={t.onClick}>
            <Icon name={t.icon} size={20} />
            <span>
              <b>{t.title}</b>
              <small>{t.text}</small>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Лента беседы: новое сообщение прокручивает вниз, если человек не листает выше. `tail` меняется с содержимым. */
export function ChatFeed({ tail, children }: { tail: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useLayoutEffect(() => {
    const b = box.current;
    if (b && stick.current) b.scrollTop = b.scrollHeight;
  }, [tail]);
  return (
    <div
      ref={box}
      className="uk-chat__feed"
      role="log"
      aria-live="polite"
      onScroll={(e) => {
        const b = e.currentTarget;
        stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 80;
      }}
    >
      {children}
    </div>
  );
}

export function ChatDay({ children }: { children: ReactNode }) {
  return <span className="uk-chat__day">{children}</span>;
}

export interface ChatFile {
  key: string;
  name: string;
  /** Адрес картинки; у документа — пусто. */
  url: string | null;
  image: boolean;
}

/** Сообщение сотрудника: справа, вложения над текстом. */
export function ChatUser({ text, files, onOpen }: { text: string; files: ChatFile[]; onOpen: (key: string) => void }) {
  return (
    <div className="uk-chat__user">
      {files.length > 0 && <FileTiles files={files} onOpen={onOpen} />}
      {text && <p className="uk-chat__bubble">{text}</p>}
    </div>
  );
}

/** Вложения плиткой: картинка или значок файла, имя, «×» — если можно убрать. */
export function FileTiles({ files, onOpen, onRemove }: { files: ChatFile[]; onOpen?: (key: string) => void; onRemove?: (key: string) => void }) {
  return (
    <div className="uk-files">
      {files.map((f) => (
        <span key={f.key} className="uk-files__one">
          <button type="button" className="uk-files__open" disabled={!onOpen} onClick={() => onOpen?.(f.key)} title={f.name}>
            {f.image && f.url ? <img src={f.url} alt="" /> : <Icon name={f.image ? "photo" : "file"} size={20} />}
            <span>{f.name}</span>
          </button>
          {onRemove && (
            <IconButton label={tr("kit.remove_file", { name: f.name })} onClick={() => onRemove(f.key)}>
              <Icon name="close" size={16} strokeWidth={2} />
            </IconButton>
          )}
        </span>
      ))}
    </div>
  );
}

/** Ответ Помощника; `waiting` — ещё думает. */
export function ChatAnswer({ waiting, failed, children }: { waiting?: string; failed?: boolean; children?: ReactNode }) {
  return (
    <div className="uk-chat__answer" data-failed={failed || undefined}>
      <span className="uk-chat__mark" aria-hidden="true">
        <Icon name="assistant" size={18} />
      </span>
      <div className="uk-chat__body">
        {waiting ? (
          <span className="uk-chat__wait" role="status">
            {waiting}
            <i aria-hidden="true" />
            <i aria-hidden="true" />
            <i aria-hidden="true" />
          </span>
        ) : (
          children
        )}
      </div>
    </div>
  );
}

/** Карточка черновика в ответе: «Приход № 14 · Черновик» и «Открыть ›». */
export function ChatDoc({ title, details, href }: { title: string; details: string; href: string }) {
  return (
    <div className="uk-chat__doc">
      <Icon name="file" size={24} />
      <span className="uk-chat__doc-text">
        <span>
          <b>{title}</b> <DocStatus status="draft" />
        </span>
        <small>{details}</small>
      </span>
      <a className="uk-btn uk-btn--secondary" href={href}>
        {tr("kit.open_arrow")}
      </a>
    </div>
  );
}

/** «Источник: Склад › Товары ›». */
export function ChatSources({ items }: { items: { title: string; href: string | null }[] }) {
  return (
    <small className="uk-chat__src">
      {tr("kit.source")}{" "}
      {items.map((s, n) => (
        <Fragment key={s.title}>
          {n > 0 && ", "}
          {s.href ? <a href={s.href}>{s.title} ›</a> : s.title}
        </Fragment>
      ))}
    </small>
  );
}

/** 👍 👎 · «Связаться с поддержкой». */
export function ChatRate({ value, onRate, onHuman }: { value: number | null; onRate: (v: number | null) => void; onHuman?: () => void }) {
  return (
    <span className="uk-chat__rate">
      <IconButton label={tr("kit.helpful")} aria-pressed={value === 1} onClick={() => onRate(value === 1 ? null : 1)}>
        👍
      </IconButton>
      <IconButton label={tr("kit.not_helpful")} aria-pressed={value === -1} onClick={() => onRate(value === -1 ? null : -1)}>
        👎
      </IconButton>
      {onHuman && (
        <Button variant="text" onClick={onHuman}>
          {tr("kit.call_human")}
        </Button>
      )}
    </span>
  );
}

/**
 * Поле с вложениями и голосом — в чате, обращении и ответе поддержке. Enter отправляет, Shift + Enter — новая строка;
 * файлы — кнопками, перетаскиванием или вставкой из буфера.
 */
export function Composer({
  label,
  placeholder,
  value,
  onChange,
  onSend,
  sendLabel,
  files,
  onFiles,
  onRemoveFile,
  accept,
  voice,
  busy,
  canSend,
  rows = 2,
  hint,
  children,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  /** Кнопка с текстом («Отправить»); без него — стрелка. */
  sendLabel?: string;
  files: ChatFile[];
  onFiles: (files: File[]) => void;
  onRemoveFile: (key: string) => void;
  /** Какие файлы, кроме фото, можно приложить: «application/pdf». */
  accept?: string;
  voice?: { state: "idle" | "recording" | "working"; seconds: number; onToggle: () => void; onCancel: () => void };
  busy?: boolean;
  canSend: boolean;
  rows?: number;
  hint?: ReactNode;
  children?: ReactNode;
}) {
  const id = useId();
  const area = useRef<HTMLTextAreaElement>(null);
  const [over, setOver] = useState(false);
  // Поле растёт вместе с текстом, до шести строк.
  useLayoutEffect(() => {
    const a = area.current;
    if (!a) return;
    a.style.height = "auto";
    a.style.height = `${Math.min(a.scrollHeight, 160)}px`;
  }, [value]);
  const drop = useCallback(
    (e: DragEvent | ClipboardEvent, list: FileList | undefined) => {
      if (!list?.length) return;
      e.preventDefault();
      onFiles([...list]);
    },
    [onFiles],
  );
  const pick = (images: boolean) => (
    <label className="uk-icon-btn" title={images ? tr("kit.attach_photo") : tr("kit.attach_file")}>
      <Icon name={images ? "photo" : "clip"} size={20} />
      <input
        type="file"
        multiple
        accept={images ? "image/*" : accept}
        aria-label={images ? tr("kit.attach_photo") : tr("kit.attach_file")}
        className="uk-visually-hidden"
        onChange={(e) => {
          onFiles([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
    </label>
  );
  const recording = voice && voice.state === "recording";
  const mm = voice ? `${Math.floor(voice.seconds / 60)}:${String(voice.seconds % 60).padStart(2, "0")}` : "";
  return (
    <div
      className="uk-composer"
      data-over={over || undefined}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        drop(e, e.dataTransfer.files);
      }}
    >
      {files.length > 0 && <FileTiles files={files} onRemove={onRemoveFile} />}
      <textarea
        id={id}
        ref={area}
        rows={rows}
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onPaste={(e) => drop(e, e.clipboardData.files)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if (canSend && !busy) onSend();
        }}
      />
      {children}
      <div className="uk-composer__tools">
        {pick(true)}
        {accept && pick(false)}
        {voice &&
          (voice.state === "working" ? (
            <span className="uk-composer__voice" role="status">
              {tr("kit.recognizing")}
            </span>
          ) : (
            <IconButton label={recording ? tr("kit.voice_done") : tr("kit.voice_start")} aria-pressed={recording} onClick={voice.onToggle}>
              <Icon name={recording ? "stop" : "mic"} size={20} />
            </IconButton>
          ))}
        {recording && (
          <span className="uk-composer__voice" role="status">
            {tr("kit.listening")} {mm}
            <Button variant="text" onClick={voice.onCancel}>
              {tr("kit.cancel")}
            </Button>
          </span>
        )}
        {hint && <span className="uk-composer__hint">{hint}</span>}
        <span className="uk-composer__send">
          {sendLabel ? (
            <Button variant="primary" disabled={!canSend || busy} onClick={onSend}>
              {sendLabel}
            </Button>
          ) : (
            <button type="button" className="uk-composer__go" aria-label={tr("kit.send")} title={tr("kit.send")} disabled={!canSend || busy} onClick={onSend}>
              <Icon name="send" size={18} strokeWidth={2} />
            </button>
          )}
        </span>
      </div>
    </div>
  );
}

/** Низ чата: поле и подпись под ним. */
export function ChatFoot({ note, children }: { note: string; children: ReactNode }) {
  return (
    <div className="uk-chat__foot">
      {children}
      <small>{note}</small>
    </div>
  );
}

// ——— База знаний ———

/** Разделы и статьи строками (макет Knowledge): значок, название, подпись, «›». */
export function KbList({ title, sub, rows, empty }: { title: string; sub?: string; rows: { key: string; icon: IconName; title: string; sub: string; mark?: string; href: string }[]; empty?: string }) {
  return (
    <section className="uk-card uk-kb">
      <header>
        <h2>{title}</h2>
        {sub && <span>{sub}</span>}
      </header>
      {rows.length === 0 && <p className="uk-kb__empty">{empty}</p>}
      {rows.map((r) => (
        <a key={r.key} href={r.href} className="uk-kb__row">
          <Icon name={r.icon} size={20} />
          <span>
            <b>{r.title}</b>
            <small>{r.sub}</small>
          </span>
          {r.mark && <em>{r.mark}</em>}
          <i aria-hidden="true">›</i>
        </a>
      ))}
    </section>
  );
}

export function KbArticle({ title, meta, tools, body, foot }: { title: string; meta: string; tools?: ReactNode; body: ReactNode; foot: ReactNode }) {
  return (
    <article className="uk-card uk-kb-art">
      <header>
        <div>
          <h2>{title}</h2>
          <span>{meta}</span>
        </div>
        {tools}
      </header>
      {body}
      <footer>{foot}</footer>
    </article>
  );
}

// ——— Обращения ———

/** Сообщение переписки: своё — справа, поддержка — слева. */
export function TicketMessage({ mine, who, text, note, files, onOpen }: { mine: boolean; who: string; text: string; note?: string; files: ChatFile[]; onOpen: (key: string) => void }) {
  return (
    <div className="uk-ticket" data-mine={mine || undefined}>
      <small>{who}</small>
      {files.length > 0 && <FileTiles files={files} onOpen={onOpen} />}
      {text && <p className="uk-chat__bubble">{text}</p>}
      {note && <span className="uk-ticket__note">{note}</span>}
    </div>
  );
}

/** Снимаемая строка: «Технические данные: экран … · версия …». */
export function RemovableNote({ children, label, onRemove }: { children: ReactNode; label: string; onRemove: () => void }) {
  return (
    <div className="uk-remnote">
      <span>{children}</span>
      <IconButton label={label} onClick={onRemove}>
        <Icon name="close" size={16} strokeWidth={2} />
      </IconButton>
    </div>
  );
}
