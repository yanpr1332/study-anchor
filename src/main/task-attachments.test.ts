import {mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync,truncateSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {expect,it} from "vitest";
import {LocalStore} from "./local-store";
import {LOCAL_DB_SCHEMA_VERSION} from "../shared/local-model";
import {MAX_TASK_ATTACHMENT_BYTES,MAX_TASK_ATTACHMENTS,TASK_ATTACHMENT_ERRORS} from "../shared/task-attachment-model";
import {publicIpcErrorMessage} from "./diagnostics";
import {readPickedTaskAttachment,saveTaskAttachmentCopy} from "./task-attachment-files";
import {backupBeforeMigration,createLocalBackup} from "./local-backup";
import {inspectRecoveryFolder,recoverToNewProfile} from "./profile-recovery";

const fixture={name:"课程笔记.md",content:Buffer.from("# 本机课程笔记")};
const owner="aae9ac05-b37d-4898-aee4-5848fa28e01b";

it("scopes metadata and writes by parent, applies limits, and never touches task sync",()=>{
  const db=new LocalStore(":memory:");
  try{
    const a=db.createTask({title:"A"}),b=db.createTask({title:"B"});
    db.setTaskSyncEnabled(a.id,true,owner);
    const outgoing=db.listPersonalSyncOutbox(owner);
    const [row]=db.addTaskAttachment(a.id,fixture);
    const ref={taskId:a.id,id:row.id};
    expect(row).toEqual({id:row.id,name:fixture.name,bytes:fixture.content.length,addedAt:expect.any(String)});
    expect(db.readTaskAttachment(ref)).not.toHaveProperty("content");
    expect(Buffer.from(db.readTaskAttachment(ref,true).content)).toEqual(fixture.content);
    expect(()=>db.readTaskAttachment({...ref,path:"private.md"})).toThrow();
    expect(()=>db.readTaskAttachment({...ref,taskId:b.id})).toThrow(TASK_ATTACHMENT_ERRORS.missing);
    expect(()=>db.removeTaskAttachment({...ref,taskId:b.id})).toThrow(TASK_ATTACHMENT_ERRORS.missing);
    for(const name of ["../notes.txt","bad.exe","LPT1.txt","hidden\u202e.txt","x.md."]){
      expect(()=>db.addTaskAttachment(a.id,{...fixture,name})).toThrow(TASK_ATTACHMENT_ERRORS.file);
    }
    for(let i=1;i<MAX_TASK_ATTACHMENTS;i++)db.addTaskAttachment(a.id,fixture);
    expect(()=>db.addTaskAttachment(a.id,fixture)).toThrow(TASK_ATTACHMENT_ERRORS.full);
    expect(db.removeTaskAttachment(ref)).toHaveLength(MAX_TASK_ATTACHMENTS-1);
    expect(()=>db.removeTaskAttachment(ref)).toThrow(TASK_ATTACHMENT_ERRORS.missing);
    expect(db.listPersonalSyncOutbox(owner)).toEqual(outgoing);
    expect(db.listTasks()).toEqual(expect.arrayContaining([a,b]));
    expect(publicIpcErrorMessage("tasks:attachment-pick",Error("private folder")))
      .not.toContain("private folder");
    expect(publicIpcErrorMessage("tasks:attachment-pick",Error(TASK_ATTACHMENT_ERRORS.file)))
      .toBe(TASK_ATTACHMENT_ERRORS.file);
  }finally{db.close();}
});

it("preserves local attachment snapshots when Canvas changes or is hidden then restored",()=>{
  const db=new LocalStore(":memory:");
  const origin="https://canvas.example.test";
  const item={id:1,courseId:2,name:"Assignment",dueAt:null,htmlUrl:null,pointsPossible:100};
  try{
    const {taskId}=db.importCanvasAssignment(origin,3,item);
    const rows=db.addTaskAttachment(taskId,fixture),ref={taskId,id:rows[0].id};
    db.syncImportedCanvasAssignments(origin,3,2,[{...item,name:"New remote title"}]);
    expect(db.listTasks()[0]).toMatchObject({title:"New remote title"});
    expect(db.listTaskAttachments(taskId)).toEqual(rows);
    db.removeTask(taskId);
    expect(()=>db.readTaskAttachment(ref,true)).toThrow(TASK_ATTACHMENT_ERRORS.task);
    expect(()=>db.addTaskAttachment(taskId,fixture)).toThrow(TASK_ATTACHMENT_ERRORS.task);
    db.setCanvasTaskVisibility(taskId,true);
    expect(db.listTaskAttachments(taskId)).toEqual(rows);
  }finally{db.close();}
});

it("reads only ordinary bounded selected files and saves exact bytes without overwrite or relabel",async()=>{
  const root=mkdtempSync(join(tmpdir(),"sa-attach-files-"));
  try{
    const original=join(root,fixture.name),target=join(root,"copy.md");
    writeFileSync(original,fixture.content);
    expect(await readPickedTaskAttachment(original)).toEqual(fixture);
    await saveTaskAttachmentCopy(target,fixture.name,fixture.content);
    expect(readFileSync(target)).toEqual(fixture.content);
    await expect(saveTaskAttachmentCopy(target,fixture.name,Buffer.from("Other data")))
      .rejects.toThrow(TASK_ATTACHMENT_ERRORS.exists);
    expect(readFileSync(target)).toEqual(fixture.content);
    await expect(saveTaskAttachmentCopy(join(root,"copy.exe"),fixture.name,fixture.content))
      .rejects.toThrow(TASK_ATTACHMENT_ERRORS.extension);
    const huge=join(root,"huge.pdf");writeFileSync(huge,"");truncateSync(huge,MAX_TASK_ATTACHMENT_BYTES+1);
    await expect(readPickedTaskAttachment(huge)).rejects.toThrow(TASK_ATTACHMENT_ERRORS.file);
    if(process.platform!=="win32"){
      const alias=join(root,"alias.md");symlinkSync(original,alias);
      await expect(readPickedTaskAttachment(alias)).rejects.toThrow(TASK_ATTACHMENT_ERRORS.file);
      await expect(saveTaskAttachmentCopy(alias,fixture.name,fixture.content)).rejects.toThrow(TASK_ATTACHMENT_ERRORS.exists);
    }
    expect(readFileSync(original)).toEqual(fixture.content);
  }finally{rmSync(root,{recursive:true,force:true});}
});

it("migrates v14 and preserves attachment bytes in backup, but cascades on parent deletion",async()=>{
  const root=mkdtempSync(join(tmpdir(),"sa-attach-db-")),dest=root+"-restored";
  const path=join(root,"study-anchor-tasks.sqlite");
  try{
    const initial=new LocalStore(path);
    const task=initial.createTask({title:"Earlier task"});
    initial.updateTaskEstimate({taskId:task.id,minutes:60,expectedMinutes:null});
    initial.close();
    const old=new DatabaseSync(path);
    old.exec("DROP TABLE task_attachments; PRAGMA user_version=14");old.close();
    expect(await backupBeforeMigration(root,"study-anchor-tasks.sqlite",LOCAL_DB_SCHEMA_VERSION)).toBeTruthy();
    const db=new LocalStore(path);
    let id:string;
    try{
      expect(db.readTaskEstimate(task.id)).toBe(60);
      expect(db.listTaskAttachments(task.id)).toEqual([]);
      id=db.addTaskAttachment(task.id,fixture)[0].id;
      const backup=await createLocalBackup(root,[{name:"tasks",store:db}]);
      const report=await inspectRecoveryFolder(backup.folder);
      expect(report.databases).toMatchObject([{userVersion:LOCAL_DB_SCHEMA_VERSION,sha256Verified:true}]);
      expect(readFileSync(join(backup.folder,"manifest.json"),"utf8")).not.toContain(fixture.name);
      await recoverToNewProfile({folder:backup.folder,destination:dest,activeUserData:root,
        expectedFingerprint:report.fingerprint});
      expect(db.removeTask(task.id)).toBe(true);
      const sql=new DatabaseSync(path,{readOnly:true});
      try{expect(sql.prepare("SELECT COUNT(*) AS n FROM task_attachments").get()).toMatchObject({n:0});}
      finally{sql.close();}
    }finally{db.close();}
    const restored=new LocalStore(join(dest,"study-anchor-tasks.sqlite"));
    try{expect(Buffer.from(restored.readTaskAttachment({taskId:task.id,id},true).content)).toEqual(fixture.content);}
    finally{restored.close();}
  }finally{
    rmSync(root,{recursive:true,force:true});rmSync(dest,{recursive:true,force:true});
  }
},15_000);
