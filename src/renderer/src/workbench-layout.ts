/** Device-local workbench preferences; this schema contains no module content. */
export const WORKBENCH_LEGACY_KEY="study-anchor.workbench.layout.v1";
export const WORKBENCH_STORAGE_KEY="study-anchor.workbench.layout.v2";
export const WORKBENCH_WIDGETS=[
  "tasks","schedule","focus","knowledge","team","canvas","mail","ai",
] as const;
export type WorkbenchWidget=(typeof WORKBENCH_WIDGETS)[number];
export const WORKBENCH_PRESET_IDS=["balanced","study","collaboration","minimal"] as const;
export type WorkbenchPreset=(typeof WORKBENCH_PRESET_IDS)[number];
export type WidgetSize="normal"|"wide";
export type DropSide="before"|"after";
export type WorkbenchLayout={
  version:2;preset:WorkbenchPreset|"custom";
  order:WorkbenchWidget[];hidden:WorkbenchWidget[];wide:WorkbenchWidget[];
};
export const WORKBENCH_PRESETS:Record<WorkbenchPreset,readonly WorkbenchWidget[]>={
  balanced:["tasks","schedule","focus","knowledge","team","canvas","mail","ai"],
  study:["schedule","tasks","knowledge","focus","canvas","ai","mail","team"],
  collaboration:["team","mail","tasks","canvas","schedule","ai","knowledge","focus"],
  minimal:["schedule","tasks","focus","knowledge","team","canvas","mail","ai"],
};
const keys=new Set<string>(WORKBENCH_WIDGETS);
function widget(value:unknown):value is WorkbenchWidget{
  return typeof value==="string"&&keys.has(value);
}
function widgetList(value:unknown):value is WorkbenchWidget[]{
  return Array.isArray(value)&&value.length<=WORKBENCH_WIDGETS.length&&
    value.every(widget)&&new Set(value).size===value.length;
}
export function presetLayout(preset:WorkbenchPreset="balanced"):WorkbenchLayout{
  const order=[...WORKBENCH_PRESETS[preset]];
  return {version:2,preset,order,hidden:preset==="minimal"?order.slice(2):[],wide:[]};
}
export function parseWorkbenchLayout(value:unknown):WorkbenchLayout{
  if(!value||typeof value!=="object"||Array.isArray(value))throw Error("Invalid workbench layout");
  const o=value as Record<string,unknown>;
  const schema=Object.keys(o).sort().join(",");
  if(o.version===1?schema!=="hidden,order,preset,version":
    o.version!==2||schema!=="hidden,order,preset,version,wide")
    throw Error("Invalid workbench layout schema");
  if(o.preset!=="balanced"&&o.preset!=="study"&&o.preset!=="collaboration"&&o.preset!=="custom"&&
    !(o.preset==="minimal"&&o.version===2))
    throw Error("Unknown workbench layout preset");
  const wide:unknown=o.version===1?[]:o.wide;
  if(!widgetList(o.order)||o.order.length!==WORKBENCH_WIDGETS.length||
     !widgetList(o.hidden)||!widgetList(wide))
    throw Error("Invalid workbench order, hidden modules or widths");
  if(o.preset!=="custom"){
    const preset=presetLayout(o.preset);
    if(o.hidden.length!==preset.hidden.length||preset.hidden.some(w=>!(o.hidden as WorkbenchWidget[]).includes(w))||
       wide.length!==preset.wide.length||o.order.some((w,i)=>w!==preset.order[i]))
      throw Error("Preset layout has unexpected edits");
  }
  return {version:2,preset:o.preset,order:[...o.order],hidden:[...o.hidden],wide:[...wide]};
}
/** A legacy value is only used when there is no new value. Never delete it on upgrade. */
export function loadWorkbenchLayout(raw:string|null, legacy:string|null=null):WorkbenchLayout{
  const selected=raw??legacy;
  if(selected===null||selected.length>2048)return presetLayout();
  try{return parseWorkbenchLayout(JSON.parse(selected));}
  catch{return presetLayout();}
}
export function visibleWorkbenchWidgets(layout:WorkbenchLayout):WorkbenchWidget[]{
  return layout.order.filter(w=>!layout.hidden.includes(w));
}
export function setWidgetVisible(layout:WorkbenchLayout,key:WorkbenchWidget,show:boolean):WorkbenchLayout{
  if(!widget(key))throw Error("Invalid workbench module");
  if(show===!layout.hidden.includes(key))return layout;
  return {...layout,preset:"custom",hidden:show?layout.hidden.filter(w=>w!==key):[...layout.hidden,key]};
}
export function widgetSize(layout:WorkbenchLayout,key:WorkbenchWidget):WidgetSize{
  return layout.wide.includes(key)?"wide":"normal";
}
export function setWidgetSize(layout:WorkbenchLayout,key:WorkbenchWidget,size:WidgetSize):WorkbenchLayout{
  if(!widget(key)||(size!=="normal"&&size!=="wide"))throw Error("Invalid workbench card size");
  if(widgetSize(layout,key)===size)return layout;
  const wide=size==="wide"?[...layout.wide,key]:layout.wide.filter(w=>w!==key);
  return {...layout,preset:"custom",wide};
}
export function reorderWorkbenchWidget(layout:WorkbenchLayout,key:WorkbenchWidget,
  target:WorkbenchWidget,side:DropSide):WorkbenchLayout{
  if(!widget(key)||!widget(target)||(side!=="before"&&side!=="after"))
    throw Error("Invalid workbench move");
  if(key===target||!layout.order.includes(key)||!layout.order.includes(target))return layout;
  const order=layout.order.filter(w=>w!==key);
  order.splice(order.indexOf(target)+(side==="after"?1:0),0,key);
  if(order.every((w,i)=>w===layout.order[i]))return layout;
  return {...layout,preset:"custom",order};
}
export function moveWorkbenchWidget(layout:WorkbenchLayout,key:WorkbenchWidget,delta:-1|1):WorkbenchLayout{
  if(!widget(key))throw Error("Invalid workbench module");
  const index=layout.order.indexOf(key),target=layout.order[index+delta];
  if(index<0||!target)return layout;
  return reorderWorkbenchWidget(layout,key,target,delta===-1?"before":"after");
}
export function saveWorkbenchLayout(layout:WorkbenchLayout):string{
  return JSON.stringify(parseWorkbenchLayout(layout));
}
