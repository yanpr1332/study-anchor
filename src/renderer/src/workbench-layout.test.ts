import {describe,expect,it} from "vitest";
import {WORKBENCH_WIDGETS,WORKBENCH_PRESETS,WORKBENCH_STORAGE_KEY,
  loadWorkbenchLayout,parseWorkbenchLayout,presetLayout,saveWorkbenchLayout,
  moveWorkbenchWidget,reorderWorkbenchWidget,setWidgetSize,setWidgetVisible,visibleWorkbenchWidgets,widgetSize} from "./workbench-layout";
describe("DASH-02 workbench layout",()=>{
  it("preserves the eight-module views of the existing presets",()=>{
    expect(WORKBENCH_STORAGE_KEY).toContain("workbench");
    for(const name of ["balanced","study","collaboration"] as const){
      const layout=presetLayout(name);
      expect(layout.order).toEqual(WORKBENCH_PRESETS[name]);
      expect(new Set(layout.order)).toEqual(new Set(WORKBENCH_WIDGETS));
      expect(visibleWorkbenchWidgets(layout)).toHaveLength(8);
    }
  });
  it("supports visibility and adjacent reordering with stable serialization",()=>{
    const start=presetLayout(),changed=setWidgetVisible(start,"mail",false);
    expect(visibleWorkbenchWidgets(changed)).not.toContain("mail");
    const moved=moveWorkbenchWidget(changed,"team",-1);
    expect(moved.order.indexOf("team")).toBe(start.order.indexOf("team")-1);
    expect(moved.preset).toBe("custom");
    const serialized=saveWorkbenchLayout(moved);
    expect(loadWorkbenchLayout(serialized)).toEqual(moved);
    expect(setWidgetVisible(moved,"mail",true).hidden).not.toContain("mail");
    expect(start.hidden).toEqual([]);
    expect(start.order[0]).toBe("tasks");
    expect(moveWorkbenchWidget(start,"tasks",-1)).toBe(start);
    expect(moveWorkbenchWidget(start,"ai",1)).toBe(start);
  });
  it("resets corrupted and future-version user data instead of hiding modules",()=>{
    const bad=[
      "not JSON",JSON.stringify({version:2,preset:"balanced",
        order:[...WORKBENCH_WIDGETS],hidden:[]}),
      JSON.stringify({version:1,preset:"balanced",order:[],hidden:[]}),
      JSON.stringify({version:1,preset:"balanced",
        order:Array(8).fill("tasks"),hidden:[]}),
      JSON.stringify({version:1,preset:"balanced",
        order:[...WORKBENCH_WIDGETS],hidden:["admin"]}),
      JSON.stringify({version:1,preset:"balanced",
        order:[...WORKBENCH_WIDGETS],hidden:["mail","mail"]}),
      JSON.stringify({version:1,preset:"balanced",
        order:[...WORKBENCH_WIDGETS],hidden:["mail"]}),
      JSON.stringify({version:1,preset:"custom",
        order:[...WORKBENCH_WIDGETS],hidden:[],token:"secret"}),
      "x".repeat(2500),
    ];
    for(const value of bad){
      expect(loadWorkbenchLayout(value)).toEqual(presetLayout());
      if(value!=="not JSON"&&value.length<2048)
        expect(()=>parseWorkbenchLayout(JSON.parse(value))).toThrow();
    }
    expect(loadWorkbenchLayout(null)).toEqual(presetLayout());
  });
  it("migrates legacy view order, hidden choices and preset without changing the original",()=>{
    const old={version:1,preset:"custom",order:["mail",...WORKBENCH_WIDGETS.filter(key=>key!=="mail")],
      hidden:["canvas"]};
    const original=JSON.stringify(old);
    const next=loadWorkbenchLayout(null,original);
    expect(next).toEqual({...old,version:2,wide:[]});
    expect(JSON.stringify(old)).toBe(original);
    expect(loadWorkbenchLayout(saveWorkbenchLayout(next),original)).toEqual(next);
    expect(loadWorkbenchLayout("{invalid",original)).toEqual(presetLayout());
  });
  it("moves before/after the target without dropping hidden widgets or their widths",()=>{
    const old=setWidgetSize(setWidgetVisible(presetLayout(),"focus",false),"focus","wide");
    const first=reorderWorkbenchWidget(old,"ai","tasks","before");
    const next=reorderWorkbenchWidget(first,"tasks","mail","after");
    expect(first.order[0]).toBe("ai");
    expect(next.order.indexOf("tasks")).toBe(next.order.indexOf("mail")+1);
    expect(next.hidden).toEqual(["focus"]);
    expect(next.wide).toEqual(["focus"]);
    expect(first.order[1]).toBe("tasks");
    expect(reorderWorkbenchWidget(next,"tasks","mail","after")).toBe(next);
    expect(reorderWorkbenchWidget(next,"mail","mail","before")).toBe(next);
    expect(new Set(next.order)).toEqual(new Set(WORKBENCH_WIDGETS));
  });
  it("round-trips width changes independently of visibility and rejects unknown or duplicate width IDs",()=>{
    const base=presetLayout("study");
    const wide=setWidgetSize(base,"schedule","wide");
    const hidden=setWidgetVisible(wide,"schedule",false);
    const restored=setWidgetVisible(loadWorkbenchLayout(saveWorkbenchLayout(hidden)),"schedule",true);
    expect(widgetSize(restored,"schedule")).toBe("wide");
    expect(restored.preset).toBe("custom");
    expect(widgetSize(setWidgetSize(restored,"schedule","normal"),"schedule")).toBe("normal");
    expect(presetLayout("study").wide).toEqual([]);
    for(const bad of [["schedule","schedule"],["javascript:alert(1)"],{},null]){
      expect(()=>parseWorkbenchLayout({...wide,wide:bad})).toThrow();
    }
    expect(()=>parseWorkbenchLayout({...base,wide:["schedule"]})).toThrow();
    expect(()=>setWidgetSize(base,"schedule","freeform" as "wide")).toThrow();
  });
  it("can hide all widgets without losing restore/settings controls",()=>{
    let layout=presetLayout("study");
    for(const key of WORKBENCH_WIDGETS)
      layout=setWidgetVisible(layout,key,false);
    expect(visibleWorkbenchWidgets(layout)).toEqual([]);
    expect(loadWorkbenchLayout(saveWorkbenchLayout(layout)).hidden).toHaveLength(8);
    expect(presetLayout()).toEqual(loadWorkbenchLayout(null));
  });
});

describe("DASH-04 preset selection",()=>{
  it("persists the simple view and retains all the other module IDs for editing",()=>{
    const minimal=presetLayout("minimal");
    expect(loadWorkbenchLayout(saveWorkbenchLayout(minimal))).toEqual(minimal);
    expect(visibleWorkbenchWidgets(minimal)).toEqual(["schedule","tasks"]);
    expect(new Set(minimal.order)).toEqual(new Set(WORKBENCH_WIDGETS));
    const custom=setWidgetVisible(minimal,"knowledge",true);
    expect(custom.preset).toBe("custom");
    expect(visibleWorkbenchWidgets(loadWorkbenchLayout(saveWorkbenchLayout(custom))))
      .toEqual(["schedule","tasks","knowledge"]);
    expect(visibleWorkbenchWidgets(presetLayout("balanced"))).toHaveLength(8);
  });
  it("keeps old study and collaboration preferences compatible and rejects inconsistent named presets",()=>{
    for(const id of ["balanced","study","collaboration"] as const){
      const {wide:_,...old}=presetLayout(id);
      expect(loadWorkbenchLayout(null,JSON.stringify({...old,version:1}))).toEqual(presetLayout(id));
    }
    const minimal=presetLayout("minimal");
    for(const candidate of [
      {...minimal,hidden:[]},
      {...minimal,hidden:[...minimal.hidden.slice(1),"tasks"]},
      {...minimal,wide:["tasks"]},
      {version:1,preset:minimal.preset,order:minimal.order,hidden:minimal.hidden},
    ])expect(()=>parseWorkbenchLayout(candidate)).toThrow();
  });
});
