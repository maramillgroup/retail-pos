import { useCallback, useEffect, useState, type ReactNode } from "react";
import { confirmLeave } from "@retail/ui-kit";
import { api, type FaceStatus } from "@desktop/api/client";
import { ChangePinForm } from "@desktop/app/ChangePin";
import { failText, useEnv } from "../app/env";
import { go } from "../app/nav";
import { faceChanged, faceText, useFaceAvailable } from "../app/face";
import { tr } from "../i18n";
import { FaceSheet } from "../ui/FaceSheet";
import { Block, Btn, Header, IconBtn, Line, Page, Sheet, Switch, initial } from "../ui/parts";

/** Кто вошёл: первая буква, имя и роль. */
function Who() {
  const { me } = useEnv();
  return (
    <div className="m-person">
      <span className="m-ava">{initial(me.display_name)}</span>
      <span>
        <b>{me.display_name}</b>
        <small>{me.role_name}</small>
      </span>
    </div>
  );
}

/**
 * «Персонал › Мой профиль» (макет «Вход, выход и подтверждения», страница 3): Face ID — одна настройка на вход и на подтверждения,
 * только на личном телефоне, — и смена своего PIN-кода.
 */
export function ProfilePage({ chips, onBack }: { chips?: ReactNode; onBack: () => void }) {
  const env = useEnv();
  const { session, me, toast } = env;
  const can = useFaceAvailable();
  const [face, setFace] = useState<FaceStatus | null>(null);
  const [open, setOpen] = useState<"face" | "pin" | null>(null);
  const load = useCallback(() => void api.faceStatus(session).then(setFace, () => undefined), [session]);
  useEffect(() => load(), [load]);
  const turn = async (on: boolean) => {
    if (on) return setOpen("face");
    try {
      await api.faceDisable(session);
      faceChanged();
      load();
    } catch (e) {
      const text = failText(env, e, tr("kit.do_failed"));
      if (text) toast(text);
    }
  };
  return (
    <>
      <Header title={tr(chips ? "kit.staff" : "app.my_profile")} onBack={onBack}>
        <IconBtn icon="search" label={tr("kit.search")} onClick={() => go("#/search")} />
      </Header>
      {chips}
      <div className="m-scroll">
      <Block>
        <Who />
      </Block>
      {face && (
        <Block>
          {!face.own_device ? (
            <Line title={faceText.name()} sub={tr("m.face_shared")} />
          ) : can ? (
            <Switch label={faceText.name()} sub={tr("m.face_what")} on={face.user_id === me.user_id} onChange={(on) => void turn(on)} />
          ) : (
            can === false && <Line title={faceText.name()} sub={faceText.absent()} />
          )}
        </Block>
      )}
      <Block>
        <Line title={tr("app.change_pin")} onClick={() => setOpen("pin")} />
        {/* Раздела «Настройки» у роли нет, а тема, размер текста, вид списков (замечание 1110) и свои уведомления (1421) — у каждого. */}
        {!me.menu.some((m) => m.section === "settings") && (
          <>
            <Line title={tr("kit.notifications")} onClick={() => go("#/settings/notify")} />
            <Line title={tr("m.phone_page")} onClick={() => go("#/settings/phone")} />
          </>
        )}
        <Line title={tr("m.lock")} onClick={() => confirmLeave(() => (api.left(env.session, "lock"), env.onLock(null, true)))} />
      </Block>
      </div>
      {open === "face" && (
        <FaceSheet
          known={null}
          onDone={() => {
            setOpen(null);
            load();
          }}
          onClose={() => setOpen(null)}
        />
      )}
      {open === "pin" && (
        <Page title={tr("app.change_pin")} onBack={() => setOpen(null)}>
          <div className="m-own-pin m-pad16">
            <ChangePinForm
              session={session}
              knownCurrent={null}
              forced={false}
              onDone={() => {
                setOpen(null);
                toast(tr("app.pin_changed"));
              }}
              onCancel={() => setOpen(null)}
            />
          </div>
        </Page>
      )}
    </>
  );
}

/** Меню сотрудника на общем телефоне: касание кружка с первой буквой на «Главной». */
export function PersonSheet({ onClose }: { onClose: () => void }) {
  const { me, session, onLock, onSwitch } = useEnv();
  const then = (run: () => void) => () => {
    onClose();
    run();
  };
  return (
    <Sheet title={me.display_name} sub={me.role_name} onClose={onClose}>
      <Btn kind="main" icon="user" onClick={then(onSwitch)}>
        {tr("m.exit")}
      </Btn>
      <div className="m-sheet__list">
        <Line icon="user" title={tr("app.my_profile")} onClick={then(() => go("#/staff/me"))} />
        <Line icon="lock" title={tr("m.lock")} onClick={then(() => confirmLeave(() => (api.left(session, "lock"), onLock(null, true))))} />
      </div>
    </Sheet>
  );
}
