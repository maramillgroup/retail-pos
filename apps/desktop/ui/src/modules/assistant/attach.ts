import { useCallback, useState } from "react";
import { saveBytes, type ChatFile } from "@retail/ui-kit";
import { api, type AiFile } from "../../api/client";
import { compress, usePhotos } from "../stock/receipt/photos";
import { tr } from "../../i18n";

/** Мелкий текст накладной на 1600 px не прочесть: фото для Помощника крупнее, чем фото товара. */
const SIDE = 2400;
export const MAX_FILES = 10;

const image = (mime: string) => mime.startsWith("image/");

/** Вложения для показа: картинки — с адресом, документы — значком. */
export function useFileTiles(session: string, files: AiFile[]): ChatFile[] {
  const urls = usePhotos(
    session,
    files.map((f) => (image(f.mime) ? f.id : null)),
  );
  return files.map((f, i) => ({ key: f.id, name: f.name, url: urls[i] ?? null, image: image(f.mime) }));
}

/** Вложения набираемого сообщения: фото уменьшается, файл уходит на сервер сразу, к сообщению — его id. */
export function useAttachments(session: string, onError: (text: string) => void) {
  const [files, setFiles] = useState<AiFile[]>([]);
  const [loading, setLoading] = useState(0);
  const tiles = useFileTiles(session, files);
  const add = useCallback(
    async (list: File[]) => {
      if (files.length + list.length > MAX_FILES) return onError(tr("assistant.max_files", { max: MAX_FILES }));
      setLoading((n) => n + 1);
      try {
        for (const f of list) {
          if (!image(f.type) && f.type !== "application/pdf") throw new Error(tr("assistant.file_kinds"));
          const saved = await api.attachFile(session, image(f.type) ? await compress(f, SIDE) : f, f.name);
          setFiles((all) => [...all, saved]);
        }
      } catch (e) {
        onError(e instanceof Error ? e.message : tr("assistant.file_failed"));
      } finally {
        setLoading((n) => n - 1);
      }
    },
    [session, files.length, onError],
  );
  return {
    files,
    tiles,
    loading: loading > 0,
    add: (list: File[]) => void add(list),
    remove: (id: string) => setFiles((all) => all.filter((f) => f.id !== id)),
    clear: () => setFiles([]),
  };
}

/** Документ из переписки — в окно «Сохранить». */
export async function saveAttachment(session: string, f: AiFile) {
  saveBytes(f.name, await api.fileBytes(session, f.id), f.mime);
}
