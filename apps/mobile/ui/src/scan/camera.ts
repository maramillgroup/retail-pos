import type { ReaderOptions } from "zxing-wasm/reader";
import readerWasm from "zxing-wasm/reader/zxing_reader.wasm?url";
import { nativeShell } from "../app/phone";

/**
 * Камера телефона. В приложении — плагин `barcode-scanner`: изображение лежит под страницей, страница на это время
 * прозрачная. В браузере (iPhone через Safari, ADR-0095) — `getUserMedia` и свой разбор кадра: готового
 * распознавания штрихкодов в Safari нет.
 */
interface Scanned {
  content: string;
}

const inApp = () => nativeShell() !== null;

/** Приложение показывает камеру под страницей, браузер — в самой странице. */
export const cameraUnderPage = inApp;

export const hasCamera = () => inApp() || typeof navigator.mediaDevices?.getUserMedia === "function";

const call = <T>(cmd: string, args?: Record<string, unknown>) => {
  const app = nativeShell();
  return app ? (app.invoke(`plugin:barcode-scanner|${cmd}`, args) as Promise<T>) : Promise.reject(new Error("no camera"));
};

/** Ждёт следующий код; `null` — в кадре его нет. */
export interface Scanner {
  next: () => Promise<string | null>;
  stop: () => void;
}

/** `null` — доступ к камере не разрешён. */
export async function openCamera(video: HTMLVideoElement): Promise<Scanner | null> {
  return inApp() ? openNative() : openWeb(video);
}

async function openNative(): Promise<Scanner | null> {
  const now = await call<{ camera: string }>("check_permissions");
  const state = now.camera === "granted" || now.camera === "denied" ? now.camera : (await call<{ camera: string }>("request_permissions")).camera;
  if (state !== "granted") return null;
  return {
    next: async () => (await call<Scanned>("scan", { windowed: true, formats: ["EAN_13", "EAN_8", "UPC_A", "UPC_E", "CODE_128", "CODE_39", "QR_CODE"] })).content.trim() || null,
    stop: () => void call("cancel").catch(() => undefined),
  };
}

const READ: ReaderOptions = { formats: ["EAN13", "EAN8", "UPCA", "UPCE", "Code128", "Code39", "QRCode"], tryHarder: true, tryRotate: true, maxNumberOfSymbols: 1 };
/** Между кадрами: чаще незачем, а телефон греется. */
const FRAME_MS = 120;

async function openWeb(video: HTMLVideoElement): Promise<Scanner | null> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
  } catch (e) {
    if (e instanceof DOMException && e.name === "NotAllowedError") return null;
    throw e;
  }
  const stop = () => {
    for (const t of stream.getTracks()) t.stop();
    video.srcObject = null;
  };
  try {
    const { prepareZXingModule, readBarcodes } = await import("zxing-wasm/reader");
    prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? readerWasm : prefix + path) } });
    video.srcObject = stream;
    // Не ждём: пока показ не начался, `next` отвечает «кода нет», а не держит экран закрытым.
    video.play().catch(() => undefined);
    const canvas = document.createElement("canvas");
    const draw = canvas.getContext("2d", { willReadFrequently: true });
    if (!draw) throw new Error("canvas");
    return {
      stop,
      next: async () => {
        await new Promise((r) => window.setTimeout(r, FRAME_MS));
        const { videoWidth: w, videoHeight: h } = video;
        if (!w || !h) return null;
        canvas.width = w;
        canvas.height = h;
        draw.drawImage(video, 0, 0);
        const [found] = await readBarcodes(draw.getImageData(0, 0, w, h), READ);
        return found?.text.trim() || null;
      },
    };
  } catch (e) {
    stop();
    throw e;
  }
}

/** Настройки телефона открывает только приложение. */
export const openPhoneSettings = inApp() ? () => void call("open_app_settings").catch(() => undefined) : null;
