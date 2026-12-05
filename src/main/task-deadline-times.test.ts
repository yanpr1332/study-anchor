import {afterEach,describe,expect,it} from "vitest";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {LocalStore} from "./local-store";
import {PlanningStore} from "./planning-store";
import {LOCAL_DB_SCHEMA_VERSION} from "../shared/local-model";

const opened=new Set<LocalStore|PlanningStore>();
function close(store:LocalStore|PlanningStore){opened.delete(store);store.close();}
afterEach(()=>{for(const store of opened)close(store);});
function local(path=":memory:"){const s=new LocalStore(path);opened.add(s);return s;}
function planner(){const s=new PlanningStore(":memory:");opened.add(s);return s;}
const owner="aae9ac05-b37d-4898-aee4-5848fa28e01b";
const today="2026-12-06",now=new Date(2026,11,5,12);
const settings={startDate:today,days:2,dailyStart:"18:00",dailyEnd:"21:00",minutesPerTask:45};

describe("personal local deadline time",()=>{
  it("saves a minute (including midnight), preserves unrelated edits and clears a changed date",()=>{
    const db=local();
    const task=db.createTask({title:"Write draft",dueDate:today,dueMinute:0});
    expect(task.dueMinute).toBe(0);
    expect(db.updateTask({id:task.id,description:"keep time"}).dueMinute).toBe(0);
    expect(db.updateTask({id:task.id,dueDate:"2026-12-07"}).dueMinute).toBeUndefined();
    expect(db.updateTask({id:task.id,dueMinute:1177}).dueMinute).toBe(1177);
    expect(db.updateTask({id:task.id,dueMinute:null}).dueMinute).toBeUndefined();
    expect(db.updateTask({id:task.id,dueDate:null}).dueMinute).toBeUndefined();
    expect(()=>db.updateTask({id:task.id,dueMinute:1200})).toThrow("选择日期");
    for(const dueMinute of [-1,1440,1200.5,"19:30"])expect(()=>db.createTask({title:"x",dueDate:today,dueMinute})).toThrow();
  });

  it("does not export the minute or enqueue a time-only update on an enrolled task",()=>{
    const db=local(),task=db.createTask({title:"Personal",dueDate:today,dueMinute:1170});
    db.setTaskSyncEnabled(task.id,true,owner);
    const before=db.listPersonalSyncOutbox(owner);
    expect(before).toHaveLength(1);
    expect(JSON.stringify(before)).not.toContain("dueMinute");
    db.updateTask({id:task.id,dueMinute:1140,title:task.title});
    expect(db.listPersonalSyncOutbox(owner)).toEqual(before);
    expect(db.listTasks()[0].dueMinute).toBe(1140);
  });

  it("does not replace a Canvas official timestamp with a personal minute",()=>{
    const db=local();
    const {taskId}=db.importCanvasAssignment("https://canvas.example.test",1,{
      id:1,courseId:2,name:"Canvas task",dueAt:"2026-12-06T11:30:00Z",htmlUrl:null,pointsPossible:null,
    });
    expect(()=>db.updateTask({id:taskId,dueMinute:1200})).toThrow("Canvas");
    expect(db.listTasks()[0].source?.officialDueAt).toBe("2026-12-06T11:30:00.000Z");
  });

  it("upgrades a v20 profile without inventing times, and persists explicit new times after reopen",()=>{
    const dir=mkdtempSync(join(tmpdir(),"sa-deadline-v20-")),path=join(dir,"tasks.sqlite");
    try{
      const existing=local(path),task=existing.createTask({title:"Keep v20 task",dueDate:today});
      close(existing);
      const old=new DatabaseSync(path);
      old.exec("DROP TABLE task_deadline_reminders; DROP TRIGGER clear_deadline_time_on_day_change; DROP TABLE task_deadline_times; PRAGMA user_version=20");
      old.close();
      const migrated=local(path);
      expect(migrated.listTasks()).toEqual([task]);
      migrated.updateTask({id:task.id,dueMinute:1199});close(migrated);
      const reopened=local(path);
      expect(reopened.listTasks()[0]).toMatchObject({id:task.id,dueDate:today,dueMinute:1199});
      close(reopened);
      const check=new DatabaseSync(path);
      expect(check.prepare("PRAGMA user_version").get()).toMatchObject({user_version:LOCAL_DB_SCHEMA_VERSION});
      check.close();
    }finally{for(const s of opened)close(s);rmSync(dir,{recursive:true,force:true});}
  });

  it("migrates v21 with reminders off and persists explicitly selected lead times after restart",()=>{
    const dir=mkdtempSync(join(tmpdir(),"sa-reminder-v21-")),path=join(dir,"tasks.sqlite");
    try{
      const fresh=local(path),task=fresh.createTask({title:"Keep v21 deadline",dueDate:today,dueMinute:1215});
      close(fresh);
      const old=new DatabaseSync(path);
      old.exec("DROP TABLE task_deadline_reminders; PRAGMA user_version=21");
      old.close();
      const migrated=local(path);
      expect(migrated.listTasks()).toEqual([task]);
      expect(migrated.updateTask({id:task.id,reminderMinutes:[1440,15]}).reminderMinutes).toEqual([15,1440]);
      close(migrated);
      const reopened=local(path);
      expect(reopened.listTasks()[0]).toMatchObject({dueMinute:1215,reminderMinutes:[15,1440]});
      expect(reopened.updateTask({id:task.id,description:"unrelated"}).reminderMinutes).toEqual([15,1440]);
      expect(reopened.updateTask({id:task.id,dueDate:"2026-12-07"})).not.toHaveProperty("reminderMinutes");
      expect(reopened.updateTask({id:task.id,dueMinute:1215})).not.toHaveProperty("reminderMinutes");
    }finally{for(const s of opened)close(s);rmSync(dir,{recursive:true,force:true});}
  });

  it("applies reminder edits atomically, rejects invalid/source-only input and never queues a local-only edit",()=>{
    const db=local();
    const task=db.createTask({title:"Study",dueDate:today,dueMinute:600,reminderMinutes:[60,15]});
    db.setTaskSyncEnabled(task.id,true,owner);
    const pending=db.listPersonalSyncOutbox(owner);
    expect(JSON.stringify(pending)).not.toMatch(/reminder|dueMinute/);
    expect(db.updateTask({id:task.id,reminderMinutes:[30,1440]}).reminderMinutes).toEqual([30,1440]);
    expect(db.listPersonalSyncOutbox(owner)).toEqual(pending);
    expect(()=>db.updateTask({id:task.id,dueDate:null,reminderMinutes:[15]})).toThrow("截止时刻");
    expect(()=>db.updateTask({id:task.id,dueMinute:null,reminderMinutes:[15]})).toThrow("截止时刻");
    expect(db.listTasks()[0]).toMatchObject({dueDate:today,dueMinute:600,reminderMinutes:[30,1440]});
    for(const reminderMinutes of [[15,15],[0],[15,30,60,1440],["15"],"15",Array(1)]){
      expect(()=>db.updateTask({id:task.id,reminderMinutes})).toThrow("提醒时间无效");
    }
    expect(()=>db.createTask({title:"Missing time",dueDate:today,reminderMinutes:[15]})).toThrow("截止时刻");
    expect(db.updateTask({id:task.id,dueMinute:null})).not.toHaveProperty("reminderMinutes");
    const {taskId}=db.importCanvasAssignment("https://canvas.example.test",1,{
      id:1,courseId:2,name:"Canvas task",dueAt:"2026-12-06T11:30:00Z",htmlUrl:null,pointsPossible:null,
    });
    expect(()=>db.updateTask({id:taskId,reminderMinutes:[30]})).toThrow("Canvas");
  });

  it("projects only bounded active personal timings to the native reminder scheduler",()=>{
    const db=local();
    const task=db.createTask({title:"Private title",description:"Private notes",dueDate:today,dueMinute:1439,reminderMinutes:[60,15]});
    db.createTask({title:"No reminder",dueDate:today,dueMinute:1200});
    db.createTask({title:"Out of range",dueDate:"2026-12-12",dueMinute:1200,reminderMinutes:[30]});
    db.importCanvasAssignment("https://canvas.example.test",1,{
      id:1,courseId:2,name:"Canvas task",dueAt:"2026-12-06T11:30:00Z",htmlUrl:null,pointsPossible:null,
    });
    const get=()=>db.listPersonalReminderCandidates(today,"2026-12-07");
    expect(get()).toEqual([{day:today,startMinute:1439,minutes:15},{day:today,startMinute:1439,minutes:60}]);
    db.setTaskStatus({id:task.id,status:"in_progress",expectedStatus:"todo"});
    expect(get()).toHaveLength(2);
    db.setTaskStatus({id:task.id,status:"deferred",expectedStatus:"in_progress"});
    expect(get()).toEqual([]);
    db.setTaskStatus({id:task.id,status:"completed",expectedStatus:"deferred"});
    expect(get()).toEqual([]);
  });

  it("uses same-day deadline ordering and rejects edited, stale and AI slots beyond the minute",()=>{
    const db=local(),p=planner();
    const untimed=db.createTask({title:"Untimed",priority:"high",dueDate:today});
    const timed=db.createTask({title:"Strict",dueDate:today,dueMinute:1125});
    const all=db.listTasks();
    const draft=p.propose(settings,all,now);
    expect(draft.blocks.map(b=>[b.taskId,b.startMinute])).toEqual([[timed.id,1080],[untimed.id,1125]]);
    const input={proposalId:draft.id,blockIds:[draft.blocks[0].id],edits:[]};
    expect(()=>p.apply({...input,edits:[{blockId:draft.blocks[0].id,day:today,startMinute:1095}]},all,now))
      .toThrow("截止日");
    expect(()=>p.proposeFromAI(settings,all,[{taskId:timed.id,day:today,startMinute:1095}],now))
      .toThrow("deadline");
    expect(p.listCommitted()).toEqual([]);
    expect(p.proposeFromAI(settings,all,[{taskId:timed.id,day:today,startMinute:1080}],now).blocks)
      .toHaveLength(1);
    const adjusted=db.updateTask({id:timed.id,dueMinute:1110});
    expect(()=>p.apply(input,[untimed,adjusted],now)).toThrow("changed");
    const next=p.propose(settings,db.listTasks(),now);
    expect(next.blocks.map(b=>b.taskId)).toEqual([untimed.id]);
    expect(p.propose({...settings,startDate:"2026-12-07"},[adjusted],now).blocks).toEqual([]);
  });
});
