import {describe,it,expect,afterEach} from "vitest";
import {randomUUID} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {buildFocusInsights,requireFocusTimeZone,type FocusInsightRow} from "./focus-insights";
import {LocalStore} from "./local-store";
import {LOCAL_DB_SCHEMA_VERSION} from "../shared/local-model";
import {backupBeforeMigration,createLocalBackup} from "./local-backup";
import {inspectRecoveryFolder} from "./profile-recovery";
const row=(ended_at:string,elapsed_seconds=60,completed=1,
  time_source="recorded"):FocusInsightRow=>({
  ended_at,elapsed_seconds,completed,points:completed?Math.floor(elapsed_seconds/60):0,
  time_source,
});
const roots:string[]=[];
const stores:LocalStore[]=[];
afterEach(()=>{
  while(stores.length)stores.pop()!.close();
  while(roots.length)rmSync(roots.pop()!,{force:true,recursive:true});
});
describe("FOC-005 local calendar date summaries",()=>{
  it("assigns sessions to their end-date in a user IANA zone rather than UTC",()=>{
    const now=new Date("2026-11-25T04:00:00.000Z");
    const report=buildFocusInsights([
      row("2026-11-24T15:30:00.000Z",45),
      row("2026-11-24T16:30:00.000Z",45),
    ],"Asia/Shanghai",now);
    expect(report.days.slice(-2).map(x=>[x.day,x.sessions,x.minutes]))
      .toEqual([["2026-11-24",1,0],["2026-11-25",1,0]]);
    // Aggregate seconds before minute flooring; never truncate each session.
    expect(report.last7).toMatchObject({sessions:2,minutes:1,completedSessions:2});
    expect(report.currentStreakDays).toBe(2);
    expect(report.days).toHaveLength(30);
    expect(report.timeZone).toBe("Asia/Shanghai");
  });

  it("groups daylight-saving spring-forward dates accurately in Los Angeles",()=>{
    const now=new Date("2026-03-10T18:00:00.000Z");
    const result=buildFocusInsights([
      row("2026-03-08T07:30:00.000Z",180),
      row("2026-03-08T09:30:00.000Z",120),
      row("2026-03-09T06:30:00.000Z",60),
    ],"America/Los_Angeles",now);
    const march7=result.days.find(x=>x.day==="2026-03-07");
    const march8=result.days.find(x=>x.day==="2026-03-08");
    expect(march7).toMatchObject({sessions:1,minutes:3});
    expect(march8).toMatchObject({sessions:2,minutes:3});
    expect(result.last7.minutes).toBe(6);
    expect(result.currentStreakDays).toBe(0);
    expect(result.bestStreakDays).toBe(2);
  });

  it("keeps a streak through yesterday until today ends, without awarding it for partial work",()=>{
    const now=new Date("2026-11-25T12:00:00.000Z");
    const base=[
      row("2026-11-22T12:00:00.000Z"),
      row("2026-11-23T12:00:00.000Z"),
      row("2026-11-24T12:00:00.000Z"),
      row("2026-11-25T09:00:00.000Z",70,0),
    ];
    const report=buildFocusInsights(base,"UTC",now);
    expect(report.currentStreakDays).toBe(3);
    expect(report.last7).toMatchObject({sessions:4,completedSessions:3});
    expect(buildFocusInsights([...base,
      row("2026-11-25T10:00:00.000Z")],"UTC",now).currentStreakDays).toBe(4);
    expect(buildFocusInsights([
      row("2026-11-23T12:00:00.000Z")],"UTC",now).currentStreakDays).toBe(0);
  });

  it("tracks estimated legacy sessions without claiming measured wall time",()=>{
    const r=buildFocusInsights([
      row("2026-11-25T10:00:00.000Z",90,1,"estimated"),
      row("2026-11-25T11:00:00.000Z",30,0),
    ],"UTC",new Date("2026-11-25T12:00:00.000Z"));
    expect(r.last30.minutes).toBe(2);
    expect(r.estimatedSessions).toBe(1);
    expect(r.days[29]).toMatchObject({estimatedSessions:1,recordedSessions:1});
  });

  it("excludes outdated history and distinguishes the preceding week",()=>{
    const now=new Date("2026-11-25T12:00:00.000Z");
    const r=buildFocusInsights([
      row("2026-10-20T12:00:00.000Z",1200),
      row("2026-11-15T12:00:00.000Z",120),
      row("2026-11-25T11:00:00.000Z",180),
    ],"UTC",now);
    expect(r.last30).toMatchObject({sessions:2,minutes:5});
    expect(r.previous7).toMatchObject({sessions:1,minutes:2});
    expect(r.last7).toMatchObject({sessions:1,minutes:3});
  });

  it("rejects invalid timezone, impossible timestamps and corrupt points",()=>{
    for(const v of ["","Unknown/Zone","UTC; DROP TABLE focus_sessions","A".repeat(200),42]){
      expect(()=>requireFocusTimeZone(v)).toThrow();
    }
    const now=new Date("2026-11-25T12:00:00.000Z");
    expect(()=>buildFocusInsights([row("2026-11-26T00:00:00.000Z")],"UTC",now))
      .toThrow("Invalid stored");
    expect(()=>buildFocusInsights([
      {...row("2026-11-25T09:00:00.000Z"),points:-1},
    ],"UTC",now)).toThrow("Invalid stored");
  });

  it("queries the entire bounded SQLite window rather than the last-500 history list",()=>{
    const root=mkdtempSync(join(tmpdir(),"sa-focus-insights-"));roots.push(root);
    const file=join(root,"data.sqlite");
    const store=new LocalStore(file);stores.push(store);
    const sql=new DatabaseSync(file);
    const end=new Date(Date.now()-3600000).toISOString();
    const start=new Date(Date.now()-3660000).toISOString();
    sql.exec("BEGIN IMMEDIATE");
    const insert=sql.prepare(
      "INSERT INTO focus_sessions "+
      "(id,title,planned_minutes,elapsed_seconds,completed,points,"+
      "started_at,ended_at,time_source) VALUES(?,?,?,?,?,?,?,?,?)"
    );
    for(let i=0;i<520;i++){
      insert.run(randomUUID(),"Synthetic offline test",1,60,1,1,start,end,"recorded");
    }
    sql.exec("COMMIT");sql.close();
    expect(store.listFocusSessions()).toHaveLength(500);
    const today=store.focusInsights("UTC");
    expect(today.last7).toMatchObject({sessions:520,completedSessions:520,
      minutes:520,points:520});
    expect(today.days.reduce((sum,d)=>sum+d.sessions,0)).toBe(520);
    expect(()=>store.focusInsights("/tmp/private")).toThrow("timezone");
  });
});

describe("FOC-07 task and outcome reporting",()=>{
  it("counts all outcomes in the right period and does not merge distinct tasks with the same title",()=>{
    const now=new Date("2026-11-25T12:00:00Z");
    const recent="2026-11-25T10:00:00Z",earlier="2026-11-16T12:00:00Z";
    const a=randomUUID(),b=randomUUID();
    const r=buildFocusInsights([
      {...row(recent,50,0),task_id:a,task_title:"Same title",early_exit:"manual"},
      {...row(recent,20,0),task_id:a,task_title:"Same title",early_exit:"protection"},
      {...row(recent,120),task_id:b,task_title:"Same title"},
      row(recent,9,0,"estimated"),
      row(earlier,120),
    ],"UTC",now);
    expect(r.breakdown7.outcomes).toEqual({completed:1,manual:1,protection:1,unknown:1});
    expect(r.breakdown30.outcomes).toEqual({completed:2,manual:1,protection:1,unknown:1});
    expect(r.breakdown7.tasks.map(x=>[x.taskId,x.minutes])).toEqual([[b,2],[a,1],[null,0]]);
    expect(r.last7.minutes).toBe(3);
    expect(()=>buildFocusInsights([{...row(recent),early_exit:"manual"}],"UTC",now)).toThrow("Invalid stored");
  });

  it("upgrades v11 with a verified backup and persists task/exit context without touching task progress",async()=>{
    const root=mkdtempSync(join(tmpdir(),"sa-focus-breakdown-"));roots.push(root);
    const file=join(root,"study-anchor-tasks.sqlite");
    let db=new LocalStore(file);
    const done={sessionId:randomUUID(),plannedMinutes:2,elapsedSeconds:120};
    db.recordFocusSession({sessionId:randomUUID(),plannedMinutes:2,elapsedSeconds:30});
    const task=db.createTask({title:"Original task"});
    db.close();
    const old=new DatabaseSync(file);
    old.exec("DROP TABLE focus_session_context; PRAGMA user_version=11");old.close();
    const backupFolder=await backupBeforeMigration(root,"study-anchor-tasks.sqlite",LOCAL_DB_SCHEMA_VERSION);
    expect(backupFolder).toBeTruthy();
    db=new LocalStore(file);stores.push(db);
    const early={sessionId:randomUUID(),plannedMinutes:2,elapsedSeconds:65,earlyExit:"protection",taskId:task.id};
    const completed=db.recordFocusSession({...done,taskId:task.id});
    db.recordFocusSession(early);
    db.recordFocusSession({...early,taskId:randomUUID(),earlyExit:"manual"});
    expect(()=>db.recordFocusSession({...done,earlyExit:"protection"})).toThrow("exit reason");
    expect(()=>db.recordFocusSession({...early,taskId:"invalid"})).toThrow();
    db.updateTask({id:task.id,title:"Renamed task"});
    expect(db.listTasks()[0].completed).toBe(false);
    db.close();stores.pop();
    db=new LocalStore(file);stores.push(db);
    const recent=db.focusInsights("UTC",new Date(Date.now()+1000)).breakdown7;
    expect(recent.outcomes).toEqual({completed:1,manual:0,protection:1,unknown:1});
    expect(recent.tasks[0]).toEqual({taskId:task.id,taskTitle:"Renamed task",minutes:3,
      outcomes:{completed:1,manual:0,protection:1,unknown:0}});
    expect(db.focusSummary()).toMatchObject({sessions:3,points:completed.points});
    db.removeTask(task.id);
    const report=db.focusInsights("UTC",new Date(Date.now()+1000));
    expect(report.breakdown7.tasks[0]).toMatchObject({taskId:task.id,taskTitle:null,minutes:3});
    const saved=await createLocalBackup(root,[{name:"tasks",store:db}]);
    const inspected=await inspectRecoveryFolder(saved.folder);
    expect(inspected.databases).toMatchObject([{userVersion:LOCAL_DB_SCHEMA_VERSION,sha256Verified:true}]);
  },15_000);
  it("does not display a hidden Canvas task's title in reports",()=>{
    const db=new LocalStore(":memory:");stores.push(db);
    const origin="https://canvas.example.com";
    const {taskId}=db.importCanvasAssignment(origin,7,{id:1,courseId:2,name:"Private course title",
      htmlUrl:origin+"/courses/2/assignments/1",dueAt:null,pointsPossible:null});
    db.recordFocusSession({sessionId:randomUUID(),plannedMinutes:1,elapsedSeconds:60,taskId});
    expect(db.focusInsights("UTC").breakdown7.tasks[0].taskTitle).toBe("Private course title");
    db.setCanvasTaskVisibility(taskId,false);
    expect(db.focusInsights("UTC").breakdown7.tasks).toMatchObject([{taskId,taskTitle:null,minutes:1}]);
  });

});
