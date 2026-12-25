// Presentation-only bridge. The isolated workshop cannot query the notebook.
import { useState } from "preact/hooks";
import { request } from "./native.mjs";
export const available = !!window.AndroidCloud || !!window.YhwhIOS;
export const openAgent = () => request("agent");
let settings = {};
const palettes = {
  forest: ["#20352d", "#192b24", "#11251e"],
  ocean: ["#172f44", "#10263a", "#0c1e2b"],
  plum: ["#35283d", "#302135", "#26192b"],
  black: ["#101010", "#080808", "#000000"],
};
export function observeAgent(redraw) {
  if (!available) return;
  window.refreshAgentStyle = async () => {
    const value = await request("agentStyle");
    settings = value || {};
    redraw();
  };
  const landscape = matchMedia("(orientation: landscape)");
  landscape.addEventListener("change", redraw);
  let day = isDay();
  setInterval(() => {
    if (isDay() !== day) {
      day = isDay();
      redraw();
    }
  }, 60000);
  window.refreshAgentStyle().catch(() => {});
}
const isDay = () => { const h = new Date().getHours(); return h >= 6 && h < 18; };
export function display(prefs) {
  if (!available) return prefs;
  const root = document.documentElement.style;
  const palette = palettes[settings.theme];
  for (const [i, key] of ["--bg", "--sub", "--deep"].entries())
    root.setProperty(key, palette?.[i] || "");
  root.setProperty("--accent", settings.accent || "");
  const next = { ...prefs };
  if (settings.editorSize) next.size = settings.editorSize;
  if (settings.showArt != null) next.art = settings.showArt ? "on" : "off";
  if (settings.spellcheck != null) next.spelling = settings.spellcheck ? "on" : "off";
  if (settings.showToolbar != null) next.toolbar = settings.showToolbar ? "on" : "off";
  document.body.style.setProperty("--col", settings.articleWidth ? settings.articleWidth + "px" : "");
  return next;
}
function part(target) {
  const conditions = ["always", settings.connected ? "connected" : "disconnected",
    innerWidth > innerHeight ? "landscape" : "portrait", isDay() ? "day" : "night"];
  let value = {};
  for (const rule of settings.ui || []) {
    if (rule?.target === target && conditions.includes(rule.when || "always"))
      value = { ...value, ...rule };
  }
  return value;
}
function Control({id,order,text,click,children,primary,tag = "button",compact,override,after,customOnly}) {
  const p = part(id);
  if (customOnly && !Object.keys(p).length) return null;
  if (p.visible === false && id !== "agent") return null;
  const Tag = tag;
  const name = override ?? (p.title || text);
  const style = {
    color:p.color, backgroundColor:p.background, borderColor:p.borderColor,
    borderWidth:p.borderWidth ?? (p.borderColor ? 1 : undefined),
    borderStyle:(p.borderWidth || p.borderColor) ? "solid" : undefined,
    borderRadius:p.radius, padding:p.padding, fontFamily:p.font,
    fontWeight:p.bold == null ? undefined : p.bold ? 700 : 400,
    fontSize:p.size, textAlign:p.align,
    justifyContent:p.align === "left" ? "flex-start" : p.align === "right" ? "flex-end" : undefined,
    order:order == null ? undefined : p.order ?? order,
    width:p.width === "full" ? "100%" : p.width === "fit" ? "fit-content" : undefined,
  };
  return <Tag class={"agent-control" + (primary ? " primary" : "") + (id === "agent" ? " agent-launch" : "")}
    style={compact ? undefined : style} onClick={click}
    aria-label={click && [name,p.subtitle].filter(Boolean).join(", ")}>
    {compact ? "▣" : <>{p.icon || children}<span style={id === "title" ? {color:p.color} : undefined}>{name}
      {p.subtitle && <small style={{fontSize:p.subtitleSize,color:p.subtitleColor}}>{p.subtitle}</small>}
    </span>{after}</>}
  </Tag>;
}
export function AgentButton({compact,order}) {
  return available ? <Control id="agent" compact={compact} order={order} text={settings.connected ? "Agent tools" : "Connect agent"} click={openAgent}>▣</Control> : null;
}
export function AgentWelcome({heading,sync,Icon,actions}) {
  const key = "home.welcomeLine";
  const [line, setLine] = useState(() => localStorage.getItem(key));
  const [draft, edit] = useState(null);
  function save(event) {
    event.preventDefault();
    const value = draft.trim();
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
    setLine(value || null);
    edit(null);
  }
  const pencil = <button type="button" aria-label="Edit welcome line" class="welcome-pencil"
    onClick={() => edit(line ?? (part("title").title || heading))}><Icon name="pencil"/></button>;
  return <>
    {draft === null
      ? <Control id="title" order={20} override={line ?? undefined} text={heading} tag="h1" after={pencil}/>
      : <form class="welcome-line-edit" onSubmit={save} style={{order:20}}>
          <input aria-label="Welcome line" autoFocus value={draft}
            onInput={e => edit(e.currentTarget.value)}
            onKeyDown={e => {if (e.key === "Escape") {e.preventDefault(); edit(null);}}}/>
          <button aria-label="Save welcome line"><Icon name="check"/></button>
          <button type="button" aria-label="Cancel editing" onClick={() => edit(null)}><Icon name="x"/></button>
        </form>}
    <Control id="intro" customOnly order={30} text="" tag="p"/>
    <Control id="home" customOnly order={40} text="New note" primary click={actions.home}><Icon name="square-pen"/></Control>
    <Control id="places" customOnly order={50} text="Open a box" click={actions.places}><Icon name="folder-open"/></Control>
    <Control id="sync" customOnly order={60} text={sync} click={actions.sync}><Icon name="cloud"/></Control>
    <AgentButton order={70}/>
    {Array.from({length:8},(_,i)=>{
      const id = "extra" + (i+1);
      const p = part(id);
      if (!p.title) return null;
      const action = Object.hasOwn(actions,p.action) ? actions[p.action] : undefined;
      return <Control key={id} id={id} order={80+i} tag={action ? "button" : "p"} click={action}/>;
    })}
  </>;
}
