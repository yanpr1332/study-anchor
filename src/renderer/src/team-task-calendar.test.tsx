import { renderToStaticMarkup } from "react-dom/server";
import { afterEach,describe,expect,it,vi } from "vitest";
import type { SharedTask } from "../../shared/cloud-model";
import TeamTaskCalendar from "./TeamTaskCalendar";
import { buildTeamTaskWeek } from "./team-task-calendar";

const make=(id:string,patch:Partial<SharedTask>={}):SharedTask=>({
  id,workspace_id:"workspace",created_by:"me",title:id,due_date:"2026-12-31",
  assigned_to:"me",completed:false,created_at:"2026-12-01T08:00:00Z",
  updated_at:"2026-12-01T08:00:00Z",...patch,
});

describe("shared team deadline calendar",()=>{
  afterEach(()=>vi.useRealTimers());

  it("keeps civil dates through year boundaries and only groups this week's tasks",()=>{
    const r=buildTeamTaskWeek([
      make("last-day"),make("sunday",{due_date:"2027-01-03",completed:true}),
      make("next-monday",{due_date:"2027-01-04"}),make("undated",{due_date:null}),
    ],"workspace",{kind:"team"},"2027-01-01");
    expect(r.days.map(d=>d.day)).toEqual([
      "2026-12-28","2026-12-29","2026-12-30","2026-12-31","2027-01-01","2027-01-02","2027-01-03",
    ]);
    expect(r.days[3].tasks.map(t=>t.id)).toEqual(["last-day"]);
    expect(r.days[6].tasks.map(t=>t.id)).toEqual(["sunday"]);
    expect(r).toMatchObject({weekTotal:2,total:4,completed:1,undated:1});
  });

  it("counts each authorized task once, excludes other workspaces, and limits Mine to current assignee",()=>{
    const r=buildTeamTaskWeek([
      make("first",{workspace_id:"different-workspace",completed:true}),make("first"),
      make("first",{completed:true}),make("other",{assigned_to:"other",completed:true}),
      make("unassigned",{assigned_to:null}),make("done",{completed:true}),
    ],"workspace",{kind:"mine",userId:"me"},"2026-12-31");
    expect(r).toMatchObject({weekTotal:2,total:2,completed:1});
    expect(r.days[3].tasks.map(t=>t.id)).toEqual(["first","done"]);
  });

  it("renders dated shared tasks and pagination but suppresses cached content when not verified",()=>{
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026,11,31,12));
    const props={workspaceId:"workspace",userId:"me",tasks:[
      make("visible",{title:"当前小组截止项"}),
      make("blocked",{workspace_id:"another",title:"其他小组的数据"}),
    ],members:[],more:true,loadingMore:false,loadMore:()=>{}};
    const verified=renderToStaticMarkup(<TeamTaskCalendar {...props} verified/>);
    expect(verified).toContain("当前小组截止项");
    expect(verified).toMatch(/datetime="2026-12-31"/i);
    expect(verified).toContain("加载更多共享任务");
    expect(verified).not.toContain("其他小组的数据");
    const unverified=renderToStaticMarkup(<TeamTaskCalendar {...props} verified={false}/>);
    expect(unverified).toContain("小组数据暂未核对");
    expect(unverified).not.toContain("当前小组截止项");
    expect(unverified).not.toContain("加载更多共享任务");
  });
});
