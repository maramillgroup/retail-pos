import type { ReactNode } from "react";
import { confirmLeave, type NumberSettings } from "@retail/ui-kit";
import type { Me } from "@desktop/api/client";
import type { Section } from "@desktop/api/generated/Section";
import { tr } from "../i18n";
import { CodeScanner } from "../scan/CodeScanner";
import { LISTS } from "../lists/defs";
import { ListScreen } from "../lists/ListScreen";
import { CARDS } from "../cards/cards";
import { Home } from "../home/Home";
import { ProfilePage } from "../home/Profile";
import { SearchPage } from "../home/SearchPage";
import { Notifications } from "../home/Notifications";
import { PhonePage } from "../home/PhonePage";
import { Till } from "../till/Till";
import { Chips, Empty, Header } from "../ui/parts";
import { DesktopScreen } from "./DesktopScreen";
import { hasForm, NewForm } from "./NewForm";
import { useEnv } from "./env";
import { go, goBack, goRoot, type Route } from "./nav";
import { tabsOf } from "./sections";
import { openCode } from "./openCode";

export interface ScreenProps {
  route: Route;
  hash: string;
  section: Section | null;
  onRead: () => void;
  onNumbers: (n: NumberSettings) => void;
  onMe: (p: Partial<Me>) => void;
  onUnlink: () => void;
}

/** Экран по адресу: свой для телефона, а чего ещё нет — экран программы для компьютера. */
export function Screen(p: ScreenProps): ReactNode {
  const env = useEnv();
  const { route, section } = p;
  switch (route.section) {
    case "search":
      return <SearchPage q={route.query.get("q") ?? ""} />;
    case "notifications":
      return <Notifications onRead={p.onRead} />;
    case "scan":
      return <CodeScanner many title={tr("m.scan_title")} onClose={() => goBack("#/")} onCode={(code) => openCode(env, code)} />;
  }
  // Личное: уведомления и внешний вид открываются и без раздела «Настройки».
  if (route.section === "settings" && route.tab === "phone") return <PhonePage onUnlink={p.onUnlink} full={env.me.menu.some((m) => m.section === "settings")} />;
  if (route.section === "settings" && ["notify", "look"].includes(route.tab)) return <Embedded {...p} section="settings" />;
  if (section === null)
    return (
      <>
        <Header title={env.me.store_name} onBack={home} />
        <Empty title={tr("kit.no_rights")} />
      </>
    );
  if (section === "pos") return <Till />;
  if (section === "home") return <Home />;

  const tabs = tabsOf(env.me, section);
  const tab = tabs.find((t) => t.key === (route.section === section ? route.tab : "")) ?? tabs[0];
  if (!tab)
    return (
      <>
        <Header title={titleOf(env.me, section)} onBack={home} />
        <Empty title={tr("kit.no_rights")} />
      </>
    );
  // Смена открывается своим адресом `#/money/shifts/<id>`.
  if (section === "staff" && tab.key === "me") return <ProfilePage chips={tabs.length > 1 && <Chips label={titleOf(env.me, section)} items={tabs} current="me" onPick={(k) => goRoot(tabs.find((t) => t.key === k)?.href ?? "#/")} />} onBack={home} />;
  const key = section === "money" && route.tab === "shifts" ? "cash" : tab.key;
  const own = `${section}/${key}`;
  const Card = CARDS[own];
  const desktop = () => <Embedded {...p} section={section} />;
  if (route.query.has("full")) return desktop();
  const made = `${own}:${route.query.get("new")}`;
  if (hasForm(made)) return <NewForm what={made} parent={tab.href} title={tab.label} query={route.query} />;
  const id = route.id ?? route.query.get("id");
  if (id && Card) return <Card key={id} id={id} parent={tab.href} query={route.query} desktop={desktop} />;
  const def = LISTS[own];
  if (!id && def) {
    // Ссылка с отбором: «Приёмки этого поставщика».
    const preset = Object.fromEntries([...route.query].filter(([k]) => def.filter && k in def.filter.none));
    return (
      <ListScreen
        key={`${own}?${route.query.toString()}`}
        def={def}
        title={titleOf(env.me, section)}
        q0={route.query.get("q") ?? ""}
        preset={Object.keys(preset).length ? preset : undefined}
        onBack={home}
        chips={<Chips label={titleOf(env.me, section)} items={tabs} current={tab.key} onPick={(k) => goRoot(tabs.find((t) => t.key === k)?.href ?? "#/")} />}
      />
    );
  }
  return <Embedded {...p} section={section} />;
}

/** Из раздела стрелка ведёт на «Главную»: там плитки остальных разделов. */
const home = () => goBack("#/home");
const titleOf = (me: Me, section: Section) => me.menu.find((m) => m.section === section)?.title ?? tr(section === "staff" ? "kit.staff" : "settings.settings");

function Embedded(p: ScreenProps & { section: Section }) {
  const env = useEnv();
  const tabs = tabsOf(env.me, p.section);
  const tab = tabs.find((t) => t.key === p.route.tab) ?? tabs[0];
  // «Изменить» из карточки: закрыли поля — снова карточка, без списка между ними.
  const edit = p.route.query.has("edit");
  const card = () => {
    const query = new URLSearchParams([...p.route.query].filter(([k]) => k !== "full" && k !== "edit")).toString();
    goBack(p.hash.split("?")[0] + (query && `?${query}`));
  };
  const inside = p.route.id !== null || ["full", "item", "card", "event"].some((k) => p.route.query.has(k));
  const back = () => goBack(p.route.query.has("card") && p.route.query.has("item") ? `${tab?.href}?item=${p.route.query.get("item")}` : (tab?.href ?? "#/"));
  // Загруженный из Excel файл не выбрасывается молча (замечание 1412).
  return (
    <DesktopScreen
      {...p}
      edit={edit}
      inside={inside}
      title={titleOf(env.me, p.section)}
      onBack={edit ? card : inside ? (p.section === "stock" ? () => confirmLeave(back) : back) : home}
      chips={!inside && tabs.length > 1 ? <Chips label={titleOf(env.me, p.section)} items={tabs} current={tab?.key ?? ""} onPick={(k) => goRoot(tabs.find((t) => t.key === k)?.href ?? "#/")} /> : null}
      onSearch={() => confirmLeave(() => go("#/search"))}
    />
  );
}
