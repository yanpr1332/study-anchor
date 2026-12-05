import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {afterEach,describe,expect,it,vi} from "vitest";
import {AIGoalPlanner} from "./ai-goal-planner";
import {AIProjectStore} from "./ai-project-store";
import {LocalStore} from "../local-store";
import {PlanningStore} from "../planning-store";

const at=new Date(2026,10,1,12);
const approvalId="a42e9abc-42e9-4a2e-8b7c-a42e9a42e9a4";
const samples=[
  {title:"梳理课程与范围",dueDate:"2026-11-05",reason:"确认覆盖范围"},
  {title:"完成专题练习",dueDate:"2026-11-12",reason:"验证应用能力"},
  {title:"模拟测验与订正",dueDate:"2026-11-20",reason:"巩固薄弱环节"},
];
const stores=new Set<AIProjectStore|LocalStore|PlanningStore>();
afterEach(()=>{for(const s of stores)s.close();stores.clear();});
function fixture(){
  const projects=new AIProjectStore(":memory:"),tasks=new LocalStore(":memory:");
  stores.add(projects);stores.add(tasks);
  const project=projects.createProject({name:"Private project name",purpose:"Private project notes"},at);
  const permission=(enabled:boolean)=>projects.setActionGrant({projectId:project.id,action:"planning.propose",enabled,expiresAt:null},at);
  permission(true);
  let now=at;
  const prepare=vi.fn((prompt:string)=>({
    approvalId,prompt,provider:"openai" as const,model:"mock",endpointLabel:"mock",
    expiresAt:new Date(at.getTime()+300_000).toISOString(),maxOutputTokens:512,
  }));
  function answer(text=JSON.stringify({milestones:samples})){
    return {text,model:"mock",usage:{inputTokens:20,outputTokens:40},createdAt:at.toISOString()};
  }
  const confirm=vi.fn(async(_id:unknown,_now?:Date,verify?:()=>void,_scope?:string)=>{
    verify?.();return answer();
  });
  const cancelScope=vi.fn();
  const planner=new AIGoalPlanner({prepare,confirm,cancelScope},projects,tasks,()=>now);
  return {tasks,project,planner,prepare,confirm,cancelScope,permission,answer,setNow:(value:Date)=>{now=value;},
    req:{projectId:project.id,goal:"三周复习并通过期末自测",deadline:"2026-11-22",weeklyHours:6}};
}
describe("goal milestones in the authorized learning project",()=>{
  it("previews only explicit fields, then creates an edited subset only on explicit apply",async()=>{
    const f=fixture();
    f.tasks.createTask({title:"Private existing task"});
    const preview=f.planner.prepare(f.req);
    expect(preview.prompt).toContain(f.req.goal);
    expect(preview.prompt).toContain('"weeklyHours":6');
    expect(preview.prompt).not.toMatch(/Private/);
    expect(preview.prompt).not.toContain(f.project.id);
    expect(f.confirm).not.toHaveBeenCalled();
    const draft=await f.planner.confirm(approvalId);
    expect(f.confirm).toHaveBeenCalledWith(approvalId,at,expect.any(Function),"project-goal");
    expect(draft.milestones).toHaveLength(3);
    expect(f.tasks.listTasks()).toHaveLength(1);
    const req={draftId:draft.id,items:[{id:draft.milestones[1].id,title:"修改后的专题练习",dueDate:"2026-11-13"}]};
    const result=f.planner.apply(req);
    expect(result).toMatchObject([{title:"修改后的专题练习",dueDate:"2026-11-13",description:"",source:null,completed:false}]);
    expect(f.tasks.listTasks()).toHaveLength(2);
    expect(()=>f.planner.apply(req)).toThrow("过期");
    const calendar=new PlanningStore(":memory:");stores.add(calendar);
    expect(calendar.propose({startDate:"2026-11-12",days:2,dailyStart:"18:00",dailyEnd:"20:00",minutesPerTask:30},
      result,at).blocks.map(m=>m.taskId)).toEqual([result[0].id]);
    expect(calendar.listCommitted()).toEqual([]);
  });

  it("rejects non-goal data and out-of-range inputs",()=>{
    const f=fixture();
    for(const patch of [{taskIds:[]},{deadline:"2026-11-04"},{deadline:"2027-08-15"},{weeklyHours:81}]){
      expect(()=>f.planner.prepare({...f.req,...patch})).toThrow();
    }
    f.permission(false);
    expect(()=>f.planner.prepare(f.req)).toThrow("planning.propose");
    expect(f.prepare).not.toHaveBeenCalled();
  });

  it("checks revocation both before the request and after response latency",async()=>{
    const f=fixture();
    f.planner.prepare(f.req);f.permission(false);
    await expect(f.planner.confirm(approvalId)).rejects.toThrow("planning.propose");
    expect(f.confirm).not.toHaveBeenCalled();
    f.permission(true);f.planner.prepare(f.req);
    f.confirm.mockImplementationOnce(async(_id,_now,verify)=>{
      verify?.();
      f.permission(false);
      return f.answer();
    });
    await expect(f.planner.confirm(approvalId)).rejects.toThrow("未创建任务");
    expect(f.tasks.listTasks()).toEqual([]);
  });

  it("fails closed on malformed, forged, or unordered suggestions and keeps task writes zero",async()=>{
    const f=fixture();
    for(const milestones of [
      [{...samples[0],taskId:approvalId},samples[1]],
      [samples[1],samples[0]],
      [samples[0],{...samples[1],dueDate:"2026-11-26"}],
      [samples[0]],
    ]){
      f.planner.prepare(f.req);
      f.confirm.mockResolvedValueOnce(f.answer(JSON.stringify({milestones})));
      await expect(f.planner.confirm(approvalId)).rejects.toThrow("未创建任务");
    }
    expect(f.tasks.listTasks()).toEqual([]);
  });

  it("rejects forged and reordered edits, revoked drafts and expired one-time drafts",async()=>{
    const f=fixture();f.planner.prepare(f.req);
    const d=await f.planner.confirm(approvalId);
    const items=d.milestones.slice(0,2).map(({id,title,dueDate})=>({id,title,dueDate}));
    expect(()=>f.planner.apply({draftId:d.id,items:[{...items[0],id:approvalId}]})).toThrow("不在");
    expect(()=>f.planner.apply({draftId:d.id,items:[{...items[0],dueDate:"2026-11-19"},items[1]]})).toThrow("递增");
    f.permission(false);
    expect(()=>f.planner.apply({draftId:d.id,items})).toThrow("planning.propose");
    f.permission(true);f.setNow(new Date(at.getTime()+31*60_000));
    expect(()=>f.planner.apply({draftId:d.id,items})).toThrow("过期");
    expect(f.tasks.listTasks()).toEqual([]);
  });

  it("cancels the right scope and prevents a late response from resurrecting a draft",async()=>{
    const f=fixture();f.planner.prepare(f.req);
    f.confirm.mockImplementationOnce(async()=>{
      f.planner.cancel();
      return f.answer();
    });
    await expect(f.planner.confirm(approvalId)).rejects.toThrow("取消");
    expect(f.cancelScope).toHaveBeenCalledWith("project-goal");
    expect(f.tasks.listTasks()).toEqual([]);
  });
  it("rolls the whole goal batch back if a later selected milestone fails to write",()=>{
    const dir=mkdtempSync(join(tmpdir(),"sa-goal-batch-")),path=join(dir,"tasks.sqlite");
    const tasks=new LocalStore(path);
    try{
      const raw=new DatabaseSync(path);
      raw.exec(`CREATE TRIGGER reject_goal_task BEFORE INSERT ON tasks
        WHEN NEW.title='stop' BEGIN SELECT RAISE(ABORT,'test write failure'); END`);
      raw.close();
      expect(()=>tasks.createTaskBatch([{title:"first",dueDate:"2026-11-05"},
        {title:"stop",dueDate:"2026-11-10"}],at)).toThrow("test write failure");
      expect(tasks.listTasks()).toEqual([]);
    }finally{tasks.close();rmSync(dir,{force:true,recursive:true});}
  });
});
