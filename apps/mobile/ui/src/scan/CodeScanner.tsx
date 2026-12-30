import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { CoveredContext, latinText } from "@retail/ui-kit";
import { journal } from "@desktop/app/journal";
import { useBackLayer } from "../app/nav";
import { buzz } from "../app/phone";
import { tr } from "../i18n";
import { Btn, Field, IconBtn } from "../ui/parts";
import { cameraUnderPage, hasCamera, openCamera, openPhoneSettings, type Scanner } from "./camera";

/** Тот же код держат перед камерой — второй раз не считается, пока не прошло столько. */
const SAME_MS = 1500;

/**
 * Сканер на весь экран. `many` — коды подряд, пока не закроют; `onCode` обрабатывает каждый по очереди. Камера
 * недоступна или запрещена — код вводится вручную.
 */
export function CodeScanner({ title, many = false, hint, tray, onCode, onClose }: { title: string; many?: boolean; hint?: string; tray?: ReactNode; onCode: (code: string) => void | Promise<void>; onClose: () => void }) {
  useBackLayer(onClose);
  const [state, setState] = useState<"wait" | "live" | "denied" | "none">(() => (hasCamera() ? "wait" : "none"));
  const [typed, setTyped] = useState("");
  const handler = useRef(onCode);
  handler.current = onCode;

  // Под блокировкой камера выключена, после входа включается снова.
  const covered = useContext(CoveredContext);
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (covered || !hasCamera() || !video.current) return;
    let live = true;
    let camera: Scanner | null = null;
    let last = { code: "", at: 0 };
    const view = video.current;
    void (async () => {
      try {
        camera = await openCamera(view);
        if (!live) return camera?.stop();
        if (!camera) return setState("denied");
        if (cameraUnderPage()) document.documentElement.dataset.camera = "";
        setState("live");
        while (live) {
          const code = await camera.next();
          if (!live) return;
          if (!code) continue;
          const now = Date.now();
          // Код ещё перед камерой — отсчёт заново: второй раз он считается, когда коробку убрали и поднесли снова.
          const same = many && code === last.code && now - last.at < SAME_MS;
          last = { code, at: now };
          if (same) {
            // Плагин отвечает сразу же — короткая пауза, чтобы не крутить цикл вхолостую.
            await new Promise((r) => window.setTimeout(r, 200));
            continue;
          }
          buzz();
          await handler.current(code);
          if (!many) return;
          // Пока искали товар, камеру не смотрели: коробка могла остаться в кадре — отсчёт от ответа сервера (замечание 969).
          last.at = Date.now();
        }
      } catch (e) {
        camera?.stop();
        if (!live) return;
        journal("scan", e instanceof Error ? e.message : String(e));
        delete document.documentElement.dataset.camera;
        setState("none");
      }
    })();
    return () => {
      live = false;
      delete document.documentElement.dataset.camera;
      camera?.stop();
    };
  }, [many, covered]);

  const send = () => {
    // Набрано в русской раскладке — как у сканера: коды программы латиницей (замечание 468).
    const code = latinText(typed.trim());
    if (!code) return;
    setTyped("");
    void handler.current(code);
  };
  return (
    <div className="m-cam" role="dialog" aria-modal="true" aria-label={title}>
      {/* Не `hidden`: скрытому видео Safari не отдаёт кадры. */}
      <video ref={video} className="m-cam__video" autoPlay playsInline muted data-live={(state === "live" && !cameraUnderPage()) || undefined} />
      <div className="m-cam__top">
        <IconBtn icon="close" label={tr("kit.close")} onClick={onClose} />
        <h1>{title}</h1>
      </div>
      <div className="m-cam__view">
        {state === "live" && <span className="m-cam__frame" />}
        {state === "live" && <p>{tr("m.scan_aim")}</p>}
        {state === "denied" && <p>{tr("m.scan_denied")}</p>}
        {state === "denied" && openPhoneSettings && <Btn onClick={openPhoneSettings}>{tr("m.scan_open_settings")}</Btn>}
        {state === "none" && <p>{tr("m.scan_no_camera")}</p>}
      </div>
      <div className="m-cam__tray">
        {hint && <p className="m-note">{hint}</p>}
        {state !== "live" && (
          <form
            className="m-pad0"
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
          >
            <Field label={tr("m.scan_code")} value={typed} inputMode="text" onChange={(e) => setTyped(e.target.value)} />
            <Btn kind="soft" type="submit" disabled={!typed.trim()}>
              {tr("m.find")}
            </Btn>
          </form>
        )}
        {tray}
      </div>
    </div>
  );
}
