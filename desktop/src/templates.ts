// Instant, tested personal tools built on the same app SDK as generated apps.

import { readNumber, readString } from "@5d-tech/agent-core";
import type { JsonObject } from "@portal-protocol/core/v1";
import { decorateAppHtml } from "./app-sdk.ts";
import type { App } from "./builder.ts";

export type TemplateKind = "timer" | "list" | "tracker";

/** Reads one supported template identifier. */
export function templateKind(
  value: string | undefined,
): TemplateKind | undefined {
  return value === "timer" || value === "list" || value === "tracker"
    ? value
    : undefined;
}

/** Normalizes editable configuration without admitting arbitrary code or markup. */
export function templateConfig(
  kind: TemplateKind,
  config: JsonObject = {},
): JsonObject {
  if (kind === "timer")
    return {
      seconds: Math.min(
        86400,
        Math.max(1, Math.round(readNumber(config.seconds) ?? 180)),
      ),
    };
  if (kind === "tracker")
    return {
      label: (readString(config.label) ?? "Progress").slice(0, 80),
      step: Math.min(
        1000,
        Math.max(1, Math.round(readNumber(config.step) ?? 1)),
      ),
      goal: Math.min(
        1_000_000,
        Math.max(1, Math.round(readNumber(config.goal) ?? 10)),
      ),
    };
  return {
    placeholder: (readString(config.placeholder) ?? "Something to do…").slice(
      0,
      100,
    ),
  };
}

const TIMER = `
const root = document.createElement('main'); root.className='stack';
const heading=document.createElement('h1');heading.textContent=title;
const display=document.createElement('output');display.className='display';display.setAttribute('aria-live','off');
const duration=document.createElement('input');duration.type='number';duration.min='1';duration.max='1440';duration.step='0.1';duration.value=String(config.seconds/60);
const label=document.createElement('label');label.textContent='Minutes';label.append(duration);
const status=document.createElement('p');status.className='muted';status.setAttribute('role','status');
let state={remaining:config.seconds,end:0};let rang=false;
/** Returns the remaining time from the persisted deadline. */
function remaining(){return state.end?Math.max(0,(state.end-Date.now())/1000):state.remaining;}
/** Draws time without writing a save every second. */
function render(){const left=Math.ceil(remaining());display.textContent=String(Math.floor(left/60)).padStart(2,'0')+':'+String(left%60).padStart(2,'0');start.textContent=state.end?'Pause':'Start';duration.disabled=Boolean(state.end);status.textContent=state.end?(left?'Counting down. You can close this window.':'Time’s up!'):'Ready when you are.';if(state.end&&left===0&&!rang){rang=true;app.sound();}}
/** Saves only explicit user decisions. */
function commit(next){state=next;rang=false;app.setState(state);}
const start=app.button('Start',()=>{if(state.end)commit({remaining:remaining(),end:0});else{const seconds=state.remaining>0?state.remaining:config.seconds;commit({remaining:seconds,end:Date.now()+seconds*1000});}});
const reset=app.button('Reset',()=>{const minutes=Number(duration.value);if(Number.isFinite(minutes)&&minutes>0&&minutes<=1440)commit({remaining:minutes*60,end:0});});
duration.addEventListener('change',()=>{const minutes=Number(duration.value);if(Number.isFinite(minutes)&&minutes>0&&minutes<=1440)commit({remaining:minutes*60,end:0});});
const row=document.createElement('div');row.className='row';row.append(start,reset);root.append(heading,display,label,row,status);app.mount(root);
/** Restores a valid timer state without echoing a save. */
function restore(value){state=value&&Number.isFinite(value.remaining)&&value.remaining>=0&&Number.isFinite(value.end)&&value.end>=0?value:{remaining:config.seconds,end:0};render();}
app.onReady(restore);app.onChange(restore);setInterval(render,250);
`;
const LIST = `
const root=document.createElement('main');root.className='stack';const heading=document.createElement('h1');heading.textContent=title;
const row=document.createElement('div');row.className='row';const input=document.createElement('input');input.placeholder=config.placeholder;input.setAttribute('aria-label','New item');input.maxLength=180;input.style.flex='1';
const list=document.createElement('ul');list.style.padding='0';list.style.listStyle='none';const status=document.createElement('p');status.className='muted';status.setAttribute('role','status');let items=[];
/** Commits the entire small list after one edit. */
function commit(){app.setState({items});}
/** Adds a trimmed item and keeps focus in the input. */
function add(){const text=input.value.trim();if(!text)return;if(items.length>=40){status.textContent='This list holds 40 items. Remove one before adding more.';return;}items=[...items,{id:Date.now().toString(36)+'-'+Math.random().toString(36).slice(2),text,done:false}];commit();input.value='';input.focus();}
const addButton=app.button('Add',add);input.addEventListener('keydown',e=>{if(e.key==='Enter')add();});row.append(input,addButton);root.append(heading,row,list,status);app.mount(root);
/** Rebuilds rows with safe text labels and individual accessible actions. */
function render(value){items=Array.isArray(value?.items)?value.items.filter(i=>i&&typeof i.id==='string'&&typeof i.text==='string').slice(0,40):[];list.replaceChildren();for(const item of items){const li=document.createElement('li');li.className='row';li.style.marginBottom='8px';const check=document.createElement('input');check.type='checkbox';check.checked=Boolean(item.done);check.setAttribute('aria-label','Complete '+item.text);check.onchange=()=>{items=items.map(i=>i.id===item.id?{...i,done:check.checked}:i);commit();};const text=document.createElement('span');text.textContent=item.text;text.style.flex='1';text.style.textDecoration=item.done?'line-through':'none';const remove=app.button('×',()=>{items=items.filter(i=>i.id!==item.id);commit();});remove.setAttribute('aria-label','Delete '+item.text);li.append(check,text,remove);list.append(li);}status.textContent=items.length?items.filter(i=>i.done).length+' of '+items.length+' complete':'A fresh list. Add your first item.';}
app.onReady(render);app.onChange(render);
`;
const TRACKER = `
const root=document.createElement('main');root.className='stack';const heading=document.createElement('h1');heading.textContent=title;const label=document.createElement('p');label.textContent=config.label;const count=document.createElement('output');count.className='display';count.setAttribute('aria-live','polite');const progress=document.createElement('progress');progress.max=config.goal;progress.setAttribute('aria-label',config.label+' progress');const status=document.createElement('p');status.className='muted';let total=0;
/** Saves one intentional counter change. */
function change(value){app.setState({count:Math.max(0,Math.min(Number.MAX_SAFE_INTEGER,value))});}
const row=document.createElement('div');row.className='row';row.append(app.button('−'+config.step,()=>change(total-config.step)),app.button('+'+config.step,()=>change(total+config.step)),app.button('Reset',()=>change(0)));root.append(heading,label,count,progress,row,status);app.mount(root);
/** Draws the persisted count and goal. */
function render(value){total=Number.isSafeInteger(value?.count)&&value.count>=0?value.count:0;count.textContent=String(total);progress.value=total;status.textContent=total>=config.goal?'Goal reached! Nice work.':(config.goal-total)+' to go.';}
app.onReady(render);app.onChange(render);
`;

/** Instantiates an offline app immediately, with no model calls. */
export function templateApp(
  kind: TemplateKind,
  id: string,
  title?: string,
  configuration: JsonObject = {},
): App {
  const config = templateConfig(kind, configuration);
  const defaults = {
    timer: { title: "Tea Timer", icon: "◷", source: TIMER },
    list: { title: "My List", icon: "☑", source: LIST },
    tracker: { title: "Tracker", icon: "▥", source: TRACKER },
  };
  const template = defaults[kind];
  const name = title?.trim().slice(0, 60) || template.title;
  const settings = JSON.stringify({ title: name, config }).replaceAll(
    "<",
    "\\u003c",
  );
  const html = decorateAppHtml(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><script>const {title,config}=${settings};${template.source}</script></body></html>`,
  );
  return {
    id,
    title: name,
    icon: template.icon,
    plan: `A personal ${kind} with automatic saving.`,
    html,
    template: kind,
    config,
    stateSchema: 1,
  };
}

/** Recognizes only simple, unambiguous requests; everything else goes to design. */
export function instantTemplate(
  request: string,
): { template: TemplateKind; config: JsonObject } | undefined {
  const text = request.trim().toLowerCase().replace(/[.!]$/u, "");
  if (
    /^(?:(?:make|build|create)(?: me)? )?(?:a |an )?(?:tiny |simple )?(?:tea )?timer$/u.test(
      text,
    )
  )
    return { template: "timer", config: {} };
  const timer =
    /^(?:(?:make|build|create)(?: me)? )?(?:a )?(\d{1,3})[ -]minute (?:tea )?timer$/u.exec(
      text,
    );
  if (timer)
    return { template: "timer", config: { seconds: Number(timer[1]) * 60 } };
  if (
    /^(?:(?:make|build|create)(?: me)? )?(?:a )?(?:tiny |simple )?(?:to-do|todo|shopping) list$/u.test(
      text,
    )
  )
    return { template: "list", config: {} };
  if (
    /^(?:(?:make|build|create)(?: me)? )?(?:a )?(?:tiny |simple )?(?:habit |tally )?(?:tracker|counter)$/u.test(
      text,
    )
  )
    return { template: "tracker", config: {} };
  return undefined;
}
