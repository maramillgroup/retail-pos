import { useEffect, useState } from "react";
import { api } from "../../../api/client";

// Фото просят у сервера с токеном сессии, поэтому показываются через адреса Blob; адреса живут, пока открыто окно.
const cache = new Map<string, Promise<string>>();

function url(session: string, id: string): Promise<string> {
  let p = cache.get(id);
  if (!p) {
    p = api.fileUrl(session, id);
    p.catch(() => cache.delete(id));
    cache.set(id, p);
  }
  return p;
}

/** Адреса фото по порядку; `null` — ещё грузится или не загрузилось. */
export function usePhotos(session: string, ids: (string | null)[]): (string | null)[] {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const key = ids.join(",");
  useEffect(() => {
    let live = true;
    for (const id of key.split(",").filter(Boolean)) {
      void url(session, id)
        .then((u) => live && setUrls((m) => (m[id] ? m : { ...m, [id]: u })))
        .catch(() => undefined);
    }
    return () => {
      live = false;
    };
  }, [session, key]);
  return ids.map((id) => (id ? (urls[id] ?? null) : null));
}

/**
 * Фото — до 1600 px по большей стороне, WebP (ТЗ 9.4); сервер принимает до 2 МБ. Окно программы на Mac в WebP не
 * сохраняет и отдаёт PNG, который для фото больше предела, — там JPEG.
 */
export async function compress(file: File, side = 1600): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * k);
    canvas.height = Math.round(bmp.height * k);
    canvas.getContext("2d")?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const as = (type: string) => new Promise<Blob | null>((ok) => canvas.toBlob(ok, type, 0.85));
    const webp = await as("image/webp");
    return (webp?.type === "image/webp" ? webp : await as("image/jpeg")) ?? file;
  } catch {
    return file;
  }
}
