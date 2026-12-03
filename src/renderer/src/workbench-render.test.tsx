import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import {createElement} from "react";
import Workbench from "./Workbench";
import WorkbenchPresets from "./WorkbenchPresets";
import {presetLayout,saveWorkbenchLayout,WORKBENCH_STORAGE_KEY,WORKBENCH_LEGACY_KEY,WORKBENCH_WIDGETS,
  setWidgetSize,setWidgetVisible} from "./workbench-layout";
import type {LocalTask,FocusSummary} from "../../shared/local-model";

const summary:FocusSummary={sessions:3,completedSessions:2,totalMinutes:65,points:50};
function task(id:string,completed=false):LocalTask{
  return {id,title:"Personal essay",description:"PRIVATE NOTES DO NOT DISPLAY",
    dueDate:"2026-11-25",priority:"high",completed,visible:true,
    hiddenAt:null,retentionExpiresAt:null,source:null,
    createdAt:"2026-11-24T00:00:00Z",updatedAt:"2026-11-24T00:00:00Z"};
}
function render(raw:string|null,legacy:string|null=null){
  vi.stubGlobal("window",{
    localStorage:{getItem:(key:string)=>{
      if(key===WORKBENCH_STORAGE_KEY)return raw;
      expect(key).toBe(WORKBENCH_LEGACY_KEY);
      return legacy;
    },setItem:vi.fn()},
    clearInterval:vi.fn(),setInterval:vi.fn(),
  });
  return renderToStaticMarkup(createElement(Workbench,{
    tasks:[task("a"),task("b",true)],summary,plannedBlocks:[],fixedEvents:[],
    version:"0.1.0",runtime:"connected",refreshSignal:0,busy:false,
    onNavigate:vi.fn(),onEditTask:vi.fn(),onCompleteTask:vi.fn(),
  }));
}
describe("workbench static semantic rendering",()=>{
  beforeEach(()=>vi.unstubAllGlobals());
  afterEach(()=>vi.unstubAllGlobals());
  it("renders actual task/focus numbers, eight accessible modules and no private notes",()=>{
    const html=render(null);
    for(const label of ["待办任务","今日学习安排","专注与奖励","知识库与复习",
      "小组协作","Canvas 课程","邮箱管理","AI 学习助手"]){
      expect(html).toContain('aria-label="'+label+'"');
    }
    expect(html).toContain("Personal essay");
    expect(html).not.toContain("PRIVATE NOTES DO NOT DISPLAY");
    expect(html).toContain("累计专注");
    expect(html).toContain("65");
    expect(html).toContain("本机数据库");
    expect(html).toContain("正在读取");
    expect(html).toContain("自定义工作台布局");
    expect(html).toContain("刷新模块状态");
  });
  it("keeps settings and rescue when all eight modules are hidden",()=>{
    let layout=presetLayout();
    for(const key of layout.order)layout=setWidgetVisible(layout,key,false);
    const html=render(saveWorkbenchLayout(layout));
    expect(html).toContain("所有模块都已隐藏");
    expect(html).toContain("显示全部模块");
    expect(html).not.toContain('aria-label="邮箱管理"');
  });
  it("renders one saved wide card without changing the standard width of other cards",()=>{
    const html=render(saveWorkbenchLayout(setWidgetSize(presetLayout(),"knowledge","wide")));
    expect(html.match(/data-wb-size="wide"/g)).toHaveLength(1);
    expect(html.match(/data-wb-size="normal"/g)).toHaveLength(7);
    expect(html).toContain('data-wb-size="wide" aria-label="知识库与复习"');
  });
  it("shows the legacy order and visibility when the new storage key is not present",()=>{
    const order=["mail",...WORKBENCH_WIDGETS.filter(key=>key!=="mail")];
    const html=render(null,JSON.stringify({version:1,preset:"custom",order,hidden:["focus"]}));
    expect(html.indexOf('aria-label="邮箱管理"')).toBeLessThan(html.indexOf('aria-label="待办任务"'));
    expect(html).not.toContain('aria-label="专注与奖励"');
    expect(html).not.toContain('data-wb-size="wide"');
  });
  it("rejects tampered localStorage layout and restores full default dashboard",()=>{
    const html=render('{"version":100,"order":[]}');
    expect(html).toContain('aria-label="邮箱管理"');
    expect(html).toContain('aria-label="专注与奖励"');
  });
});

it("restores a saved simple dashboard while keeping the layout editor reachable",()=>{
  const html=render(saveWorkbenchLayout(presetLayout("minimal")));
  expect(html).toContain('aria-label="今日学习安排"');
  expect(html).toContain('aria-label="待办任务"');
  expect(html).not.toContain('aria-label="知识库与复习"');
  expect(html).toContain("自定义工作台布局");
});

it("presents simple preview as distinct from the current workspace and offers apply/cancel",()=>{
  const html=renderToStaticMarkup(<WorkbenchPresets current="collaboration" preview="minimal"
    labelFor={key=>key} onPreview={vi.fn()} onApply={vi.fn()} onCancel={vi.fn()}/>);
  expect(html).toContain('aria-pressed="true">工作</button>');
  expect(html).toContain('aria-pressed="false">简洁</button>');
  expect(html).toContain("预览：简洁布局");
  expect(html).toContain("<li>schedule</li><li>tasks</li>");
  expect(html).toContain("应用此布局");
  expect(html).toContain("取消预览");
});
