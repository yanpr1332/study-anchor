import { afterEach,describe,expect,it } from "vitest";
import { PlanningStore } from "./planning-store";
import type { LocalTask } from "../shared/local-model";
import type { BusySlot } from "../shared/fixed-calendar-model";
import { dayOffset, MAX_PLAN_SELECTION } from "../shared/planning-model";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const opened:PlanningStore[]=[];
function db(){const x=new PlanningStore(":memory:");opened.push(x);return x;}
afterEach(()=>{while(opened.length)opened.pop()!.close();});
const now=new Date("2026-11-10T06:00:00Z");
const prefs={startDate:"2026-11-11",days:3,dailyStart:"18:00",dailyEnd:"20:00",minutesPerTask:45};
const task=(id:string,title:string,dueDate:string|null,priority:"low"|"normal"|"high"="normal"):LocalTask=>({
 id,title,dueDate,priority,description:"",completed:false,visible:true,hiddenAt:null,
 retentionExpiresAt:null,source:null,createdAt:"2026-11-10T00:00:00Z",updatedAt:"2026-11-10T01:00:00Z",
});
const alpha=task("a","Exam revision","2026-11-12","high"),beta=task("b","Write report","2026-11-15");

describe("deterministic offline study time proposals",()=>{
  it("orders by deadlines, never moves existing tasks, leaves incomplete and hidden excluded",()=>{
    const p=db();
    const result=p.propose(prefs,[
      beta,alpha,{...task("c","Hidden","2026-11-11"),visible:false},
      {...task("d","Done","2026-11-11"),completed:true},
    ],now);
    expect(result.blocks.map(b=>b.taskId)).toEqual(["a","b"]);
    expect(result.blocks.map(b=>[b.day,b.startMinute])).toEqual([
      ["2026-11-11",1080],["2026-11-11",1125],
    ]);
    expect(p.proposals()[0].blocks).toHaveLength(2);
    expect(p.listCommitted()).toHaveLength(0);
  });

  it("allows selective, edited application without mutating task authority; supports undo",()=>{
    const p=db(),all=[alpha,beta];
    const proposal=p.propose(prefs,all,now);
    const chosen=proposal.blocks.find(b=>b.taskId==="b")!;
    const result=p.apply({
      proposalId:proposal.id,blockIds:[chosen.id],
      edits:[{blockId:chosen.id,day:"2026-11-12",startMinute:1140}],
    },all,now);
    expect(result.blocks[0]).toMatchObject({
      taskId:"b",day:"2026-11-12",startMinute:1140,state:"applied",
    });
    expect(all[1].dueDate).toBe("2026-11-15");
    expect(p.listCommitted()).toHaveLength(1);
    expect(p.undo(result.id)).toBe(true);
    expect(p.listCommitted()).toHaveLength(0);
    expect(p.undo(result.id)).toBe(false);
  });

  it("rejects any overlapping selected time block and preserves atomicity",()=>{
    const p=db(),all=[alpha,beta];
    const first=p.propose(prefs,all,now);
    expect(()=>p.apply({
      proposalId:first.id,blockIds:first.blocks.map(b=>b.id),
      edits:[{blockId:first.blocks[1].id,day:first.blocks[0].day,
        startMinute:first.blocks[0].startMinute}],
    },all,now)).toThrow("overlap");
    expect(p.listCommitted()).toHaveLength(0);
  });

  it("does not apply stale task completion or changed deadline",()=>{
    const p=db(),proposal=p.propose(prefs,[alpha],now);
    const input={proposalId:proposal.id,blockIds:[proposal.blocks[0].id],edits:[]};
    expect(()=>p.apply(input,[{...alpha,completed:true}],now)).toThrow("changed");
    expect(()=>p.apply(input,[{...alpha,dueDate:"2026-11-20"}],now)).toThrow("changed");
    expect(p.listCommitted()).toHaveLength(0);
  });

  it("prevents double application or duplicate scheduling across other proposals",()=>{
    const p=db(),all=[alpha,beta];
    const one=p.propose(prefs,all,now);
    const applied=p.apply({
      proposalId:one.id,blockIds:[one.blocks[0].id],edits:[],
    },all,now);
    expect(()=>p.apply({proposalId:one.id,blockIds:[one.blocks[0].id],edits:[]},all,now))
      .toThrow("already applied");
    const next=p.propose(prefs,all,now);
    expect(next.blocks.map(b=>b.taskId)).toEqual(["b"]);
    expect(next.skipped).toMatchObject([{taskId:"a"}]);
    expect(p.listCommitted()).toHaveLength(1);
    expect(p.undo(applied.id)).toBe(true);
  });

  it("rejects forged candidate IDs, changed task IDs and out of window edits",()=>{
    const p=db(),one=p.propose(prefs,[alpha],now);
    expect(()=>p.apply({
      proposalId:one.id,blockIds:["00000000-0000-4000-8000-000000000000"],edits:[],
    },[alpha],now)).toThrow("missing");
    expect(()=>p.apply({
      proposalId:one.id,blockIds:[one.blocks[0].id],
      edits:[{blockId:one.blocks[0].id,day:"2026-11-29",startMinute:1080}],
    },[alpha],now)).toThrow("outside");
    expect(()=>p.apply({
      proposalId:one.id,blockIds:[one.blocks[0].id],
      edits:[{blockId:one.blocks[0].id,day:"2026-11-11",startMinute:1215}],
    },[alpha],now)).toThrow("outside");
  });
  it("handles leap-year civil dates without moving due dates",()=>{
    expect(dayOffset("2028-02-28",1)).toBe("2028-02-29");
    expect(dayOffset("2028-02-28",2)).toBe("2028-03-01");
  });
});

describe("offline split proposals",()=>{
  const day=prefs.startDate;
  const meeting:BusySlot={day,startMinute:1140,durationMinutes:60};
  const window={...prefs,days:1,dailyEnd:"21:00"};
  const exam={...alpha,dueDate:day};
  const splitStore=(busy:BusySlot[],estimate=120)=>{
    const p=new PlanningStore(":memory:",()=>busy,id=>id===exam.id?estimate:null);
    opened.push(p);
    return p;
  };
  const slots=(p:ReturnType<PlanningStore["propose"]>)=>
    p.blocks.map(b=>[b.taskId,b.day,b.startMinute,b.durationMinutes]);

  it("splits 120 minutes across two 60-minute gaps without touching the calendar",()=>{
    const p=splitStore([meeting]);
    const draft=p.propose(window,[exam,beta],now);
    expect(slots(draft)).toEqual([["a",day,1080,60],["a",day,1200,60]]);
    expect(draft.skipped.map(s=>s.taskId)).toEqual(["b"]);
    expect(p.listCommitted()).toEqual([]);
    expect(p.proposals()[0].blocks).toEqual(draft.blocks);
  });

  it("prefers a later contiguous fit and can otherwise split across days",()=>{
    const p=splitStore([meeting]);
    expect(slots(p.propose({...window,days:2},[alpha],now)))
      .toEqual([["a",alpha.dueDate,1080,120]]);
    expect(slots(p.propose({...prefs,days:2,dailyEnd:"19:00"},[alpha],now)))
      .toEqual([["a",day,1080,60],["a",alpha.dueDate,1080,60]]);
  });

  it("skips a split that cannot finish before the deadline and leaves space for later tasks",()=>{
    const p=splitStore([{...meeting,durationMinutes:75}]);
    const draft=p.propose({...window,days:2},[exam,beta],now);
    expect(draft.skipped).toEqual([{taskId:exam.id,reason:expect.stringContaining("可用时间不足")}]);
    expect(slots(draft)).toEqual([["b",day,1080,45]]);
  });

  it("avoids nested and unaligned fixed slots as well as committed study time",()=>{
    const p=splitStore([
      {day,startMinute:1142,durationMinutes:48},
      {day,startMinute:1161,durationMinutes:10},
    ],90);
    const manual={...beta,id:"4db060d8-cb99-46fb-82f2-ff17fdc1cb22"};
    const existing=p.createManualBlock({
      taskId:manual.id,day,startMinute:1085,durationMinutes:25,
    },[manual],now);
    const draft=p.propose({...window,dailyStart:"18:02"},[exam],now);
    expect(slots(draft)).toEqual([["a",day,1110,30],["a",day,1200,60]]);
    expect(p.listCommitted()).toEqual([existing]);
  });

  it("applies a split task as a group independently of other tasks and undoes the batch",()=>{
    const p=splitStore([meeting],90);
    const tasks=[exam,beta];
    const draft=p.propose({...window,dailyEnd:"21:15"},tasks,now);
    const ids=draft.blocks.filter(b=>b.taskId===exam.id).map(b=>b.id);
    expect(ids).toHaveLength(2);
    expect(draft.blocks.some(b=>b.taskId===beta.id)).toBe(true);
    const input={proposalId:draft.id,blockIds:ids,edits:[]};
    expect(()=>p.apply({...input,blockIds:ids.slice(0,1)},tasks,now)).toThrow("分段必须一起");
    expect(p.listCommitted()).toEqual([]);
    const batch=p.apply(input,tasks,now);
    expect(batch.blocks.map(b=>b.id)).toEqual(ids);
    expect(p.proposals()[0].blocks.find(b=>b.taskId===beta.id)?.state).toBe("proposed");
    expect(p.undo(batch.id)).toBe(true);
    expect(p.proposals()[0].blocks).toEqual(draft.blocks);
    expect(p.listCommitted()).toEqual([]);
  });

  it("rejects a whole group when a second segment is stale, overlaps, or moves after the deadline",()=>{
    const busy=[meeting];
    const p=splitStore(busy);
    const draft=p.propose({...window,days:2},[exam],now);
    const blockIds=draft.blocks.map(b=>b.id);
    const input={proposalId:draft.id,blockIds,edits:[]};
    expect(()=>p.apply(input,[{...exam,hasUnmetDependencies:true}],now)).toThrow("changed");
    expect(()=>p.apply({...input,edits:[
      {blockId:blockIds[1],day,startMinute:1080},
    ]},[exam],now)).toThrow("overlap");
    expect(()=>p.apply({...input,edits:[
      {blockId:blockIds[1],day:dayOffset(day,1),startMinute:1200},
    ]},[exam],now)).toThrow("截止日");
    busy.push({day,startMinute:1200,durationMinutes:60});
    expect(()=>p.apply(input,[exam],now)).toThrow("overlap");
    expect(p.listCommitted()).toEqual([]);
    expect(p.batches()).toEqual([]);
  });

  it("does not truncate a task at the batch cap and can use the last slot for a different task",()=>{
    const settings={...prefs,days:3,dailyEnd:"23:00",dailyStart:"17:00",minutesPerTask:15};
    const lastDay=dayOffset(prefs.startDate,2);
    const bulk=Array.from({length:MAX_PLAN_SELECTION-1},(_,i)=>task(`short-${i}`,"Review",null));
    const big={...exam,dueDate:null,priority:"normal" as const,createdAt:"2026-11-10T00:01:00Z"};
    const last={...beta,dueDate:null,createdAt:"2026-11-10T00:02:00Z"};
    const p=splitStore([{day:lastDay,startMinute:1320,durationMinutes:15}],120);
    const draft=p.propose(settings,[...bulk,big,last],now);
    expect(draft.blocks).toHaveLength(MAX_PLAN_SELECTION);
    expect(draft.blocks.at(-1)?.taskId).toBe(last.id);
    expect(draft.skipped).toEqual([{taskId:big.id,reason:expect.stringContaining("64")}]);
  });

  it("limits draft size to one selectable batch and discloses skipped tasks",()=>{
    const p=db();
    const all=Array.from({length:MAX_PLAN_SELECTION+1},(_,i)=>task(`task-${i}`,"Review",null));
    const draft=p.propose({...prefs,days:21,dailyEnd:"23:00",minutesPerTask:15},all,now);
    expect(draft.blocks).toHaveLength(MAX_PLAN_SELECTION);
    expect(draft.skipped).toEqual([{taskId:all.at(-1)!.id,reason:expect.stringContaining("64")}]);
    expect(p.apply({proposalId:draft.id,blockIds:draft.blocks.map(b=>b.id),edits:[]},all,now)
      .blocks).toHaveLength(MAX_PLAN_SELECTION);
  });
});

describe("protected daily rest in generated planning",()=>{
  const day=prefs.startDate;
  const exam={...alpha,dueDate:day};
  const withRest={...prefs,days:1,dailyEnd:"21:00",minutesPerTask:120,
    dailyRest:{start:"19:00",end:"20:00"}};
  it("splits around rest, reloads the setting, rejects an edit into rest, and permits exact boundaries",()=>{
    const p=db(),proposal=p.propose(withRest,[exam],now);
    expect(proposal.blocks.map(b=>[b.startMinute,b.durationMinutes])).toEqual([[1080,60],[1200,60]]);
    expect(p.proposals()[0].settings.dailyRest).toEqual(withRest.dailyRest);
    const blockIds=proposal.blocks.map(b=>b.id);
    expect(()=>p.apply({proposalId:proposal.id,blockIds,
      edits:[{blockId:blockIds[0],day,startMinute:1095}]},[exam],now)).toThrow("每日休息时段冲突");
    expect(p.listCommitted()).toEqual([]);
    expect(p.apply({proposalId:proposal.id,blockIds,edits:[]},[exam],now).blocks).toHaveLength(2);
  });
  it("regenerates with new constraints without moving an already confirmed block",()=>{
    const p=db(),first=p.propose({...prefs,days:1},[exam],now);
    const accepted=p.apply({proposalId:first.id,blockIds:first.blocks.map(b=>b.id),edits:[]},[exam],now);
    const next=p.propose({...withRest,minutesPerTask:45,dailyRest:{start:"18:00",end:"19:30"}},
      [exam,beta],now);
    expect(next.blocks.map(b=>[b.taskId,b.startMinute])).toEqual([[beta.id,1170]]);
    expect(next.skipped.some(s=>s.taskId===exam.id)).toBe(true);
    expect(p.listCommitted()).toEqual(accepted.blocks);
  });
  it("rejects malformed, outside, too short and misaligned rest windows",()=>{
    const p=db();
    for(const dailyRest of [
      null,{start:"18:00"},{start:"18:00",end:"18:15",data:true},
      {start:"17:45",end:"18:15"},{start:"20:45",end:"21:15"},
      {start:"18:15",end:"18:15"},{start:"18:05",end:"18:20"},
    ])expect(()=>p.propose({...withRest,dailyRest},[exam],now)).toThrow();
    expect(p.proposals()).toEqual([]);
  });
});

describe("direct task schedule editing",()=>{
  const id="4db060d8-cb99-46fb-82f2-ff17fdc1cb22";
  const owner=task(id,"New manual task","2026-11-28");
  const slot={taskId:id,day:"2026-11-21",startMinute:1080,durationMinutes:45};

  it("creates multiple independent blocks without changing task due date",()=>{
    const p=db();
    const a=p.createManualBlock(slot,[owner],now);
    const b=p.createManualBlock({...slot,startMinute:1140},[owner],now);
    expect(a).toMatchObject({taskId:id,state:"applied",batchId:expect.any(String)});
    expect(b.id).not.toBe(a.id);
    expect(p.listCommitted().map(x=>x.startMinute)).toEqual([1080,1140]);
    expect(p.proposals()).toHaveLength(0);
    expect(p.batches()).toHaveLength(0);
    expect(owner.dueDate).toBe("2026-11-28");
    expect(p.removeCommittedBlock(a.id)).toBe(true);
    expect(p.removeCommittedBlock(a.id)).toBe(false);
    expect(p.listCommitted().map(x=>x.id)).toEqual([b.id]);
    expect(p.removeCommittedBlock(b.id)).toBe(true);
    expect(p.listCommitted()).toHaveLength(0);
  });

  it("edits a single committed block with conflict checks and atomic rejection",()=>{
    const p=db();
    const a=p.createManualBlock(slot,[owner],now);
    const b=p.createManualBlock({...slot,startMinute:1140},[owner],now);
    expect(()=>p.updateCommittedBlock({blockId:a.id,day:slot.day,
      startMinute:1140,durationMinutes:60})).toThrow("overlap");
    expect(p.listCommitted().find(x=>x.id===a.id)!.startMinute).toBe(1080);
    const moved=p.updateCommittedBlock({blockId:a.id,day:"2026-11-22",
      startMinute:1200,durationMinutes:90});
    expect(moved).toMatchObject({id:a.id,day:"2026-11-22",
      startMinute:1200,durationMinutes:90,taskDueDate:"2026-11-28"});
    expect(p.listCommitted().find(x=>x.id===b.id)!.day).toBe("2026-11-21");
    expect(owner.dueDate).toBe("2026-11-28");
  });

  it("can move and undo one block without overwriting a newer slot or newly occupied time",()=>{
    const fixed:typeof slot[]=[];
    const p=new PlanningStore(":memory:",()=>fixed);opened.push(p);
    const a=p.createManualBlock(slot,[owner],now);
    const other=p.createManualBlock({...slot,startMinute:1200},[owner],now);
    const {day,startMinute,durationMinutes}=a;
    const before={day,startMinute,durationMinutes},after={...before,day:"2026-11-22"};
    const move={blockId:a.id,...after,expected:before};
    expect(()=>p.updateCommittedBlock({...move,expected:{...before,untrusted:true}})).toThrow("expected");
    expect(()=>p.updateCommittedBlock({...move,expected:{...before,durationMinutes:60}})).toThrow("已改变");
    fixed.push({...slot,day:after.day});
    expect(()=>p.updateCommittedBlock(move)).toThrow("overlap");
    expect(p.listCommitted()).toEqual([a,other]);
    fixed.length=0;
    expect(p.updateCommittedBlock(move)).toMatchObject({id:a.id,...after});
    const undo={blockId:a.id,...before,expected:after};
    expect(()=>p.updateCommittedBlock(move)).toThrow("已改变");
    fixed.push(slot);
    expect(()=>p.updateCommittedBlock(undo)).toThrow("overlap");
    fixed.length=0;
    expect(p.updateCommittedBlock(undo)).toEqual(a);
    expect(p.listCommitted()).toEqual([a,other]);
    p.updateCommittedBlock(move);
    const newer=p.updateCommittedBlock({blockId:a.id,...after,startMinute:1260});
    expect(()=>p.updateCommittedBlock(undo)).toThrow("已改变");
    expect(p.listCommitted()).toContainEqual(newer);
    expect(owner.dueDate).toBe("2026-11-28");
  });

  it("rejects conflicting fixed classes, invalid tasks, and forged input",()=>{
    const blocked=new PlanningStore(":memory:",()=>[{
      day:"2026-11-21",startMinute:1080,durationMinutes:60,
    }]);opened.push(blocked);
    expect(()=>blocked.createManualBlock(slot,[owner],now)).toThrow("overlap");
    const safe=blocked.createManualBlock({...slot,startMinute:1170},[owner],now);
    expect(()=>blocked.updateCommittedBlock({blockId:safe.id,day:slot.day,
      startMinute:1090,durationMinutes:45})).toThrow("overlap");
    expect(()=>blocked.createManualBlock({...slot,startMinute:1260},[
      {...owner,visible:false}],now)).toThrow("visible");
    expect(()=>blocked.createManualBlock({...slot,startMinute:1260},[
      {...owner,completed:true}],now)).toThrow("visible");
    expect(()=>blocked.createManualBlock({...slot,taskId:"a"},[owner],now)).toThrow();
    expect(blocked.listCommitted()).toHaveLength(1);
  });

  it("does not mutate an entire generated batch when deleting one confirmed block",()=>{
    const p=db(),generated=p.propose(prefs,[alpha,beta],now);
    const applied=p.apply({proposalId:generated.id,
      blockIds:generated.blocks.map(b=>b.id),edits:[]},[alpha,beta],now);
    expect(applied.blocks).toHaveLength(2);
    expect(p.removeCommittedBlock(applied.blocks[0].id)).toBe(true);
    expect(p.listCommitted().map(b=>b.id)).toEqual([applied.blocks[1].id]);
    expect(p.batches()[0].blocks).toHaveLength(1);
    expect(p.undo(applied.id)).toBe(true);
    expect(p.listCommitted()).toHaveLength(0);
  });

  it("migrates v1 planning files without losing confirmed blocks",()=>{
    const folder=mkdtempSync(join(tmpdir(),"ate-planner-v1-"));
    const path=join(folder,"plans.sqlite");
    try{
      const first=new PlanningStore(path);
      const manual=first.createManualBlock(slot,[owner],now);
      first.close();
      const raw=new DatabaseSync(path);
      // Exact v1 shape: no source column and user_version 1.
      raw.exec("ALTER TABLE plan_proposals DROP COLUMN source; PRAGMA user_version=1");
      raw.close();
      const migrated=new PlanningStore(path);
      expect(migrated.listCommitted()).toMatchObject([{id:manual.id,
        taskId:owner.id,day:slot.day}]);
      expect(migrated.batches()).toHaveLength(1); // v1 has no source flag
      migrated.close();
      const again=new PlanningStore(path);
      expect(again.listCommitted()).toHaveLength(1);
      again.close();
    }finally{rmSync(folder,{recursive:true,force:true});}
  });
});
