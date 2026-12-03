import {afterEach,describe,expect,it,vi} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import App from "./App";
import GlobalSearch,{GlobalSearchResults} from "./GlobalSearch";
import CalendarAgenda from "./CalendarAgenda";

afterEach(()=>vi.unstubAllGlobals());
describe("global search UI entry points",()=>{
  it("exposes the top-bar dialog from the actual application shell",()=>{
    vi.stubGlobal("window",{localStorage:{getItem:()=>null}});
    const view=renderToStaticMarkup(<App/>);
    expect(view).toContain('aria-haspopup="dialog"');
    expect(view).toContain('aria-keyshortcuts="Control+K Meta+K"');
    expect(view).toContain("全局搜索");
  });
  it("renders an accessible native dialog and local-only boundary",()=>{
    const view=renderToStaticMarkup(<GlobalSearch onClose={()=>{}} onOpen={()=>{}}/>);
    expect(view).toContain('aria-labelledby="global-search-heading"');
    expect(view).toContain('id="global-search-query"');
    expect(view).toContain("不读取邮件正文，不联网");
  });
  it("presents unavailable and truncated sections, escaping indexed text",()=>{
    const view=renderToStaticMarkup(<GlobalSearchResults busy={false} onOpen={()=>{}} result={{sections:[
      {group:"tasks",status:"ready",hasMore:true,hits:[{
        kind:"tasks",id:"task",day:null,title:"<img src=x>",detail:null,
      }]},
      {group:"mail",status:"not-connected",hasMore:false,hits:[]},
      {group:"knowledge",status:"unavailable",hasMore:false,hits:[]},
    ]}}/>);
    expect(view).toContain("&lt;img src=x&gt;");
    expect(view).not.toContain("<img");
    expect(view).toContain("请细化关键词");
    expect(view).toContain("没有可检索的已授权邮箱缓存");
    expect(view).toContain("其他来源不受影响");
  });
  it("highlights the exact calendar entry, not merely the date or matching title",()=>{
    const day="2026-12-03",title="同名课程";
    const view=renderToStaticMarkup(<CalendarAgenda view="day" selectedDay={day} today={day}
      tasks={[]} blocks={[]} sessions={[]} onSelectDate={()=>{}} onEditTask={()=>{}}
      events={["other","match"].map((id,index)=>({id,title,day,source:"manual",
        seriesId:null,sourceUid:null,createdAt:day,startMinute:480+index*60,durationMinutes:60,}))}
      searchHit={{kind:"calendar",eventKind:"fixed",id:"match",day,title,detail:null}}/>);
    expect(view.match(/data-global-search-target="true"/g)).toHaveLength(1);
    expect(view).toMatch(/data-global-search-target="true"[^>]*>.*09:00–10:00/);
  });
});
