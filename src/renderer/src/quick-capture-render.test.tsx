import {afterEach,describe,expect,it,vi} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import App from "./App";
import QuickCapture from "./QuickCapture";

afterEach(()=>vi.unstubAllGlobals());
describe("quick-capture entry point",()=>{
  it("exposes the shortcut and button in the real application top bar",()=>{
    vi.stubGlobal("window",{localStorage:{getItem:()=>null}});
    const view=renderToStaticMarkup(<App/>);
    expect(view).toContain('aria-keyshortcuts="Control+Shift+K Meta+Shift+K"');
    expect(view).toContain("快速新建");
  });
  it("shows explicit local save, notes, events and a cancel control in the dialog",()=>{
    const view=renderToStaticMarkup(<QuickCapture today="2026-12-03" onClose={()=>{}} onSaved={()=>{}} onOpen={()=>{}}/>);
    expect(view).toContain('aria-labelledby="quick-capture-title"');
    for(const copy of ["保存到本机","固定日程","本机笔记","关闭","不发信、不上传"])
      expect(view).toContain(copy);
  });
});
