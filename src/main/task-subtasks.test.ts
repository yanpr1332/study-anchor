import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {afterEach,expect,it} from "vitest";
import {LocalStore} from "./local-store";
import {LOCAL_DB_SCHEMA_VERSION} from "../shared/local-model";
import {MAX_TASK_SUBTASKS,parseSubtaskMutation} from "../shared/subtask-model";
import {backupBeforeMigration,createLocalBackup} from "./local-backup";
import {inspectRecoveryFolder,recoverToNewProfile} from "./profile-recovery";

const dirs:string[]=[],opened=new Set<LocalStore>();
function store(path=":memory:"){const db=new LocalStore(path);opened.add(db);return db;}
function close(db:LocalStore){opened.delete(db);db.close();}
afterEach(()=>{for(const db of opened)close(db);for(const dir of dirs.splice(0))rmSync(dir,{recursive:true,force:true});});
const owner="aae9ac05-b37d-4898-aee4-5848fa28e01b";

it("creates, toggles, renames and removes each subtask with strict parent and revision checks",()=>{
  const db=store(),a=db.createTask({title:"Parent A"}),b=db.createTask({title:"Parent B"});
  db.setTaskSyncEnabled(a.id,true,owner);
  const outbox=db.listPersonalSyncOutbox(owner);
  const [one]=db.mutateSubtask({action:"create",taskId:a.id,title:"  Local only  "});
  expect(one).toMatchObject({title:"Local only",completed:false,revision:1});
  const mutation={taskId:a.id,id:one.id,revision:one.revision};
  expect(()=>db.mutateSubtask({...mutation,action:"complete",completed:true,taskId:b.id})).toThrow("已修改或删除");
  const [checked]=db.mutateSubtask({...mutation,action:"complete",completed:true});
  expect(checked).toMatchObject({completed:true,revision:2});
  expect(()=>db.mutateSubtask({...mutation,action:"remove"})).toThrow("已修改或删除");
  const [renamed]=db.mutateSubtask({...mutation,revision:2,action:"rename",title:"Edited step"});
  expect(renamed).toMatchObject({title:"Edited step",completed:true,revision:3});
  expect(db.listSubtasks(b.id)).toEqual([]);
  expect(db.listTasks().find(task=>task.id===a.id)).toEqual(a);
  expect(db.listPersonalSyncOutbox(owner)).toEqual(outbox);
  expect(db.mutateSubtask({...mutation,revision:3,action:"remove"})).toEqual([]);
});

it("enforces the list capacity and rejects invalid or extraneous IPC fields",()=>{
  const db=store(),task=db.createTask({title:"Parent"});
  const request={action:"create",taskId:task.id,title:"First step"};
  for(const raw of [{...request,title:" "},{...request,title:"private\nparagraph"},
    {...request,title:"a".repeat(121)},{...request,completed:true},{...request,taskId:"abc"}]){
    expect(()=>parseSubtaskMutation(raw)).toThrow();
  }
  for(let i=0;i<MAX_TASK_SUBTASKS;i++)db.mutateSubtask({...request,title:String(i)});
  expect(()=>db.mutateSubtask(request)).toThrow("最多");
  expect(db.listSubtasks(task.id).map(x=>x.title)).toEqual(Array.from({length:MAX_TASK_SUBTASKS},(_,i)=>String(i)));
});

it("keeps private children across Canvas refresh or hide/restore without changing assignment data",()=>{
  const db=store(),origin="https://canvas.example.test";
  const remote={id:1,courseId:2,name:"Remote title",dueAt:null,htmlUrl:origin+"/courses/2/assignments/1",pointsPossible:100};
  const {taskId}=db.importCanvasAssignment(origin,3,remote);
  const [child]=db.mutateSubtask({action:"create",taskId,title:"Private notes"});
  db.syncImportedCanvasAssignments(origin,3,2,[{...remote,name:"Updated from Canvas"}]);
  expect(db.listTasks()[0]).toMatchObject({title:"Updated from Canvas",completed:false});
  expect(db.listSubtasks(taskId)).toEqual([child]);
  expect(db.removeTask(taskId)).toBe(true);
  expect(()=>db.listSubtasks(taskId)).toThrow("隐藏");
  expect(()=>db.mutateSubtask({action:"complete",taskId,id:child.id,revision:1,completed:true})).toThrow("隐藏");
  expect(db.setCanvasTaskVisibility(taskId,true)).toBe(true);
  expect(db.listSubtasks(taskId)).toEqual([child]);
});

it("migrates and backs up v12, preserves subtasks after reopen and local restore, and cascades on deletion",async()=>{
  const root=mkdtempSync(join(tmpdir(),"sa-subtasks-"));dirs.push(root);
  const path=join(root,"study-anchor-tasks.sqlite");
  let db=store(path);
  const parent=db.createTask({title:"Existing task"});close(db);
  const old=new DatabaseSync(path);old.exec("DROP TABLE task_subtasks; PRAGMA user_version=12");old.close();
  expect(await backupBeforeMigration(root,"study-anchor-tasks.sqlite",LOCAL_DB_SCHEMA_VERSION)).toBeTruthy();
  db=store(path);expect(db.listTasks()).toEqual([parent]);expect(db.listSubtasks(parent.id)).toEqual([]);
  const children=db.mutateSubtask({action:"create",taskId:parent.id,title:"Unshared preparation"});
  close(db);db=store(path);expect(db.listSubtasks(parent.id)).toEqual(children);
  const backup=await createLocalBackup(root,[{name:"tasks",store:db}]);
  expect(readFileSync(join(backup.folder,"manifest.json"),"utf8")).not.toContain("Unshared preparation");
  const inspected=await inspectRecoveryFolder(backup.folder);
  expect(inspected.databases).toMatchObject([{userVersion:LOCAL_DB_SCHEMA_VERSION,sha256Verified:true}]);
  const destination=root+"-restored";dirs.push(destination);
  await recoverToNewProfile({folder:backup.folder,destination,activeUserData:root,expectedFingerprint:inspected.fingerprint});
  const copy=store(join(destination,"study-anchor-tasks.sqlite"));
  expect(copy.listSubtasks(parent.id)).toEqual(children);
  expect(db.removeTask(parent.id)).toBe(true);
  expect(()=>db.listSubtasks(parent.id)).toThrow("不存在");
  const sql=new DatabaseSync(path,{readOnly:true});
  try{expect(sql.prepare("SELECT COUNT(*) AS n FROM task_subtasks").get()).toMatchObject({n:0});}
  finally{sql.close();}
},15_000);
