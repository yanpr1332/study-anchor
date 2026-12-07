import {afterEach,describe,expect,it} from "vitest";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {AIProjectStore} from "./ai-project-store";
import {AI_PROJECT_ACTIONS,parseAIProjectSourceGrant} from "../../shared/ai-project-model";

const now=new Date("2026-11-26T00:00:00.000Z");
let projectId="";
const taskId="ec926d48-ac41-46a1-8a4c-e9308b32b302";
const stores:AIProjectStore[]=[];
function store(){const value=new AIProjectStore(":memory:");stores.push(value);return value;}
function create(db:AIProjectStore){
  const created=db.createProject({name:"Coursework",purpose:"Prepare my weekly study plan"},now);
  projectId=created.id;
  return created;
}
function grant(db:AIProjectStore,options:Partial<{
  canReadLocal:boolean;canSendRemote:boolean;expiresAt:string|null;
}>={}){
  return db.setSourceGrant({projectId,sourceType:"task",sourceId:taskId,
    canReadLocal:true,canSendRemote:true,expiresAt:null,...options},now);
}
afterEach(()=>{while(stores.length)stores.pop()!.close();});

describe("local AI project authorization registry",()=>{
  it("creates personal local projects and persists no content or credentials in audit events",()=>{
    const db=store(),created=create(db);
    expect(created).toMatchObject({name:"Coursework",purpose:"Prepare my weekly study plan",archivedAt:null});
    expect(db.listProjects()).toHaveLength(1);
    const events=db.auditEvents(created.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({kind:"project.created",result:"recorded"});
    expect(JSON.stringify(events)).not.toContain("secret");
    expect(()=>db.createProject({name:"",purpose:""},now)).toThrow();
    expect(()=>db.createProject({name:"x",purpose:"",apiKey:"secret"},now)).toThrow();
  });
  it("requires local-read and configured model endpoint grants separately",()=>{
    const db=store();create(db);
    grant(db,{canReadLocal:true,canSendRemote:false});
    expect(()=>db.authorizeSources(projectId,"task",[taskId],"local",now)).not.toThrow();
    expect(()=>db.authorizeSources(projectId,"task",[taskId],"configured-model",now))
      .toThrow("configured model endpoint transmission");
    grant(db,{canReadLocal:true,canSendRemote:true});
    expect(()=>db.authorizeSources(projectId,"task",[taskId],"configured-model",now)).not.toThrow();
    const results=db.auditEvents(projectId).filter(x=>x.kind==="source.access").map(x=>x.result);
    expect(results).toContain("allowed");
    expect(results).toContain("denied");
    expect(db.auditEvents(projectId,1)).toHaveLength(1);
    expect(()=>db.auditEvents(projectId,101)).toThrow("Invalid AI project audit limit");
  });
  it("authorizes knowledge documents and requires the separate knowledge.answer action",()=>{
    const db=store();create(db);
    const documentId="fc926d48-ac41-46a1-8a4c-e9308b32b309";
    db.setSourceGrant({projectId,sourceType:"knowledge-document",sourceId:documentId,
      canReadLocal:true,canSendRemote:false,expiresAt:null},now);
    expect(()=>db.authorizeSources(projectId,"knowledge-document",[documentId],"local",now)).not.toThrow();
    expect(()=>db.authorizeSources(projectId,"knowledge-document",[documentId],"configured-model",now))
      .toThrow("configured model endpoint transmission");
    db.setSourceGrant({projectId,sourceType:"knowledge-document",sourceId:documentId,
      canReadLocal:true,canSendRemote:true,expiresAt:null},now);
    expect(()=>db.authorizeSources(projectId,"knowledge-document",[documentId],"configured-model",now)).not.toThrow();
    expect(()=>db.authorizeAction(projectId,"knowledge.answer",now)).toThrow();
    expect(db.setActionGrant({projectId,action:"knowledge.answer",enabled:true,expiresAt:null},now))
      .toMatchObject({enabled:true,available:true});
    expect(()=>db.authorizeAction(projectId,"knowledge.answer",now)).not.toThrow();
  });
  it.each([1,3])("migrates v%i task grants and action grants without losing data",(version)=>{
    const dir=mkdtempSync(join(tmpdir(),"study-anchor-ai-project-v1-"));
    const path=join(dir,"projects.sqlite");
    let legacyProject="";
    try{
      const first=new AIProjectStore(path);
      legacyProject=first.createProject({name:"Legacy",purpose:"Keep this project"},now).id;
      first.setSourceGrant({projectId:legacyProject,sourceType:"task",sourceId:taskId,
        canReadLocal:true,canSendRemote:true,expiresAt:null},now);
      first.setActionGrant({projectId:legacyProject,action:"planning.propose",
        enabled:true,expiresAt:null},now);
      first.close();
      const raw=new DatabaseSync(path);
      raw.exec("PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE;"+
        "CREATE TABLE ai_project_source_grants_v1("+
        "project_id TEXT NOT NULL REFERENCES ai_projects(id) ON DELETE CASCADE,"+
        (version===1?"source_type TEXT NOT NULL CHECK(source_type='task'),source_id TEXT NOT NULL,":"source_type TEXT NOT NULL CHECK(source_type IN ('task','knowledge-document')),source_id TEXT NOT NULL,")+
        "can_read_local INTEGER NOT NULL CHECK(can_read_local IN (0,1)),"+
        "can_send_remote INTEGER NOT NULL CHECK(can_send_remote IN (0,1)),"+
        "expires_at TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,revoked_at TEXT,"+
        "PRIMARY KEY(project_id,source_type,source_id),"+
        "CHECK(can_send_remote=0 OR can_read_local=1));"+
        "INSERT INTO ai_project_source_grants_v1 SELECT * FROM ai_project_source_grants;"+
        "DROP TABLE ai_project_source_grants;"+
        "ALTER TABLE ai_project_source_grants_v1 RENAME TO ai_project_source_grants;"+
        "CREATE INDEX ai_project_grants_by_source ON ai_project_source_grants(source_type,source_id);"+
        "CREATE TABLE ai_project_action_grants_v1("+
        "project_id TEXT NOT NULL REFERENCES ai_projects(id) ON DELETE CASCADE,"+
        (version===1?"action TEXT NOT NULL CHECK(action IN ('planning.propose','task.write','calendar.write','mail.send','file.write','external.tool')),":"action TEXT NOT NULL CHECK(action IN ('planning.propose','knowledge.answer','task.write','calendar.write','mail.send','file.write','external.tool')),")+
        "enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),expires_at TEXT,updated_at TEXT NOT NULL,"+
        "PRIMARY KEY(project_id,action));"+
        "INSERT INTO ai_project_action_grants_v1 SELECT * FROM ai_project_action_grants;"+
        "DROP TABLE ai_project_action_grants;"+
        "ALTER TABLE ai_project_action_grants_v1 RENAME TO ai_project_action_grants;"+
        "PRAGMA user_version="+version+"; COMMIT; PRAGMA foreign_keys=ON;");
      raw.close();
      const migrated=new AIProjectStore(path);
      try{
        expect(migrated.listProjects()).toHaveLength(1);
        expect(migrated.listSourceGrants(legacyProject)).toMatchObject([
          {sourceType:"task",sourceId:taskId,canReadLocal:true,canSendRemote:true,revokedAt:null},
        ]);
        expect(()=>migrated.authorizeSources(legacyProject,"task",[taskId],"configured-model",now)).not.toThrow();
        const documentId="fc926d48-ac41-46a1-8a4c-e9308b32b309";
        migrated.setSourceGrant({projectId:legacyProject,sourceType:"knowledge-document",sourceId:documentId,
          canReadLocal:true,canSendRemote:true,expiresAt:null},now);
        migrated.setActionGrant({projectId:legacyProject,action:"knowledge.answer",enabled:true,expiresAt:null},now);
        expect(()=>migrated.authorizeSources(legacyProject,"knowledge-document",[documentId],"configured-model",now)).not.toThrow();
        expect(()=>migrated.authorizeAction(legacyProject,"knowledge.answer",now)).not.toThrow();
        const mailBodyId="fc926d48-ac41-46a1-8a4c-e9308b32b310";
        migrated.setSourceGrant({projectId:legacyProject,sourceType:"mail-body",sourceId:mailBodyId,
          canReadLocal:true,canSendRemote:true,expiresAt:null},now);
        expect(()=>migrated.authorizeSources(legacyProject,"mail-body",[mailBodyId],"configured-model",now)).not.toThrow();
      }finally{migrated.close();}
      const check=new DatabaseSync(path);
      try{expect((check.prepare("PRAGMA user_version").get() as {user_version:number}).user_version).toBe(6);}
      finally{check.close();}
    }finally{rmSync(dir,{recursive:true,force:true});}
  });
  it("migrates early v2 databases whose action constraint omitted knowledge.answer",()=>{
    const dir=mkdtempSync(join(tmpdir(),"study-anchor-ai-project-v2-"));
    const path=join(dir,"projects.sqlite");
    let legacyProject="";
    try{
      const first=new AIProjectStore(path);
      try{
        legacyProject=first.createProject({name:"Early v2",purpose:"Preserve existing action grants"},now).id;
        first.setActionGrant({projectId:legacyProject,action:"planning.propose",
          enabled:true,expiresAt:null},now);
      }finally{first.close();}
      const raw=new DatabaseSync(path);
      raw.exec("PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE;"+
        "CREATE TABLE ai_project_action_grants_v2("+
        "project_id TEXT NOT NULL REFERENCES ai_projects(id) ON DELETE CASCADE,"+
        "action TEXT NOT NULL CHECK(action IN ('planning.propose','task.write','calendar.write','mail.send','file.write','external.tool')),"+
        "enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),expires_at TEXT,updated_at TEXT NOT NULL,"+
        "PRIMARY KEY(project_id,action));"+
        "INSERT INTO ai_project_action_grants_v2 SELECT * FROM ai_project_action_grants;"+
        "DROP TABLE ai_project_action_grants;"+
        "ALTER TABLE ai_project_action_grants_v2 RENAME TO ai_project_action_grants;"+
        "PRAGMA user_version=2; COMMIT; PRAGMA foreign_keys=ON;");
      raw.close();
      const migrated=new AIProjectStore(path);
      try{
        expect(migrated.listActionGrants(legacyProject,now)
          .find(item=>item.action==="planning.propose")?.enabled).toBe(true);
        expect(migrated.setActionGrant({projectId:legacyProject,action:"knowledge.answer",
          enabled:true,expiresAt:null},now)).toMatchObject({enabled:true,available:true});
        expect(()=>migrated.authorizeAction(legacyProject,"knowledge.answer",now)).not.toThrow();
        const mailBodyId="fc926d48-ac41-46a1-8a4c-e9308b32b310";
        migrated.setSourceGrant({projectId:legacyProject,sourceType:"mail-body",sourceId:mailBodyId,
          canReadLocal:true,canSendRemote:true,expiresAt:null},now);
        expect(()=>migrated.authorizeSources(legacyProject,"mail-body",[mailBodyId],"configured-model",now)).not.toThrow();
        const check=new DatabaseSync(path);
        try{expect((check.prepare("PRAGMA user_version").get() as {user_version:number}).user_version).toBe(6);}
        finally{check.close();}
      }finally{migrated.close();}
    }finally{rmSync(dir,{recursive:true,force:true});}
  });

  it.each([4,5])("migrates v%i to an independently gated manual calendar source",(version)=>{
    const dir=mkdtempSync(join(tmpdir(),"study-anchor-ai-project-v4-"));
    const path=join(dir,"projects.sqlite");
    const mailId="fc926d48-ac41-46a1-8a4c-e9308b32b311";
    try{
      const first=new AIProjectStore(path);
      const created=first.createProject({name:"v4 project",purpose:"Preserve mail permissions"},now);
      first.setSourceGrant({projectId:created.id,sourceType:"mail-header",sourceId:mailId,
        canReadLocal:true,canSendRemote:true,expiresAt:null},now);
      first.close();
      const raw=new DatabaseSync(path);
      raw.exec("PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE;"+
        "CREATE TABLE ai_project_source_grants_v4("+
        "project_id TEXT NOT NULL REFERENCES ai_projects(id) ON DELETE CASCADE,"+
        "source_type TEXT NOT NULL CHECK(source_type IN ('task','knowledge-document','canvas-assignment','mail-header'"+
          (version===5?",'mail-body'":"")+")),"+
        "source_id TEXT NOT NULL,can_read_local INTEGER NOT NULL CHECK(can_read_local IN (0,1)),"+
        "can_send_remote INTEGER NOT NULL CHECK(can_send_remote IN (0,1)),expires_at TEXT,created_at TEXT NOT NULL,"+
        "updated_at TEXT NOT NULL,revoked_at TEXT,PRIMARY KEY(project_id,source_type,source_id),"+
        "CHECK(can_send_remote=0 OR can_read_local=1));"+
        "INSERT INTO ai_project_source_grants_v4 SELECT * FROM ai_project_source_grants;"+
        "DROP TABLE ai_project_source_grants;"+
        "ALTER TABLE ai_project_source_grants_v4 RENAME TO ai_project_source_grants;"+
        "CREATE INDEX ai_project_grants_by_source ON ai_project_source_grants(source_type,source_id);"+
        "PRAGMA user_version="+version+"; COMMIT; PRAGMA foreign_keys=ON;");
      raw.close();
      const migrated=new AIProjectStore(path);
      try{
        expect(migrated.listSourceGrants(created.id)).toMatchObject([{sourceType:"mail-header",sourceId:mailId,canReadLocal:true,canSendRemote:true}]);
        const body=migrated.setSourceGrant({projectId:created.id,sourceType:"mail-body",sourceId:mailId,
          canReadLocal:true,canSendRemote:false,expiresAt:null},now);
        expect(body).toMatchObject({sourceType:"mail-body",canReadLocal:true,canSendRemote:false});
        expect(migrated.listSourceGrants(created.id)).toHaveLength(2);
        expect(()=>migrated.authorizeSources(created.id,"manual-calendar-event",[mailId],"local",now)).toThrow();
        migrated.setSourceGrant({projectId:created.id,sourceType:"manual-calendar-event",sourceId:mailId,
          canReadLocal:true,canSendRemote:false,expiresAt:null},now);
        expect(()=>migrated.authorizeSources(created.id,"manual-calendar-event",[mailId],"local",now)).not.toThrow();
        expect(()=>migrated.authorizeSources(created.id,"manual-calendar-event",[mailId],"configured-model",now)).toThrow();

      }finally{migrated.close();}
      const check=new DatabaseSync(path);
      try{expect((check.prepare("PRAGMA user_version").get() as {user_version:number}).user_version).toBe(6);}
      finally{check.close();}
    }finally{rmSync(dir,{recursive:true,force:true});}
  });
  it("denies implicit, expired and revoked grants, and permits explicit re-authorization",()=>{
    const db=store();create(db);
    expect(()=>db.authorizeSources(projectId,"task",[taskId],"configured-model",now)).toThrow();
    grant(db,{expiresAt:"2026-11-26T01:00:00.000Z"});
    expect(()=>db.authorizeSources(projectId,"task",[taskId],"configured-model",now)).not.toThrow();
    expect(()=>db.authorizeSources(projectId,"task",[taskId],"configured-model",
      new Date("2026-11-26T01:00:00.001Z"))).toThrow();
    expect(db.revokeSourceGrant({projectId,sourceType:"task",sourceId:taskId},now))
      .toEqual({revoked:true});
    expect(()=>db.authorizeSources(projectId,"task",[taskId],"local",now)).toThrow();
    grant(db);
    expect(()=>db.authorizeSources(projectId,"task",[taskId],"configured-model",now)).not.toThrow();
  });
  it("rejects remote send without local read, malformed resource scope and oversized grant lists",()=>{
    expect(()=>parseAIProjectSourceGrant({projectId,sourceType:"task",sourceId:taskId,
      canReadLocal:false,canSendRemote:true,expiresAt:null})).toThrow();
    const db=store();create(db);grant(db);
    expect(()=>db.authorizeSources(projectId,"task",[taskId,taskId],"configured-model",now)).toThrow();
    expect(()=>db.authorizeSources(projectId,"task",[],"configured-model",now)).toThrow();
    expect(()=>db.authorizeSources(projectId,"mail-message" as never,[taskId],"configured-model",now)).toThrow();
  });
  it("keeps every high-impact action denied by default and only grants the implemented draft action",()=>{
    const db=store();create(db);
    expect(db.listActionGrants(projectId,now).filter(x=>x.enabled)).toHaveLength(0);
    expect(db.listActionGrants(projectId,now)).toHaveLength(AI_PROJECT_ACTIONS.length);
    expect(()=>db.authorizeAction(projectId,"planning.propose",now)).toThrow();
    expect(()=>db.setActionGrant({projectId,action:"mail.send",enabled:true,expiresAt:null},now)).toThrow("not implemented");
    const action=db.setActionGrant({
      projectId,action:"planning.propose",enabled:true,expiresAt:"2026-11-27T00:00:00.000Z",
    },now);
    expect(action).toMatchObject({enabled:true,available:true});
    expect(()=>db.authorizeAction(projectId,"planning.propose",now)).not.toThrow();
    expect(()=>db.authorizeAction(projectId,"planning.propose",
      new Date("2026-11-27T00:00:00.000Z"))).toThrow();
  });
  it("archives atomically, revokes all grants and retains an audit trail",()=>{
    const db=store();create(db);grant(db);
    db.setActionGrant({projectId,action:"planning.propose",enabled:true,expiresAt:null},now);
    const archived=db.archiveProject(projectId,now);
    expect(archived.archivedAt).toBe(now.toISOString());
    expect(db.listSourceGrants(projectId)[0]).toMatchObject({
      canReadLocal:false,canSendRemote:false,revokedAt:now.toISOString(),
    });
    expect(db.listActionGrants(projectId,now).every(x=>!x.enabled)).toBe(true);
    expect(()=>db.authorizeSources(projectId,"task",[taskId],"configured-model",now)).toThrow();
    expect(()=>db.authorizeAction(projectId,"planning.propose",now)).toThrow();
    expect(()=>db.renameProject({id:projectId,name:"Renamed",purpose:""},now)).toThrow("archived");
    expect(db.auditEvents(projectId).some(x=>x.kind==="project.archived")).toBe(true);
  });
  it("persists projects and grants across a local database reopen",()=>{
    const dir=mkdtempSync(join(tmpdir(),"study-anchor-ai-project-"));
    const path=join(dir,"projects.sqlite");
    try{
      const first=new AIProjectStore(path);
      let created:ReturnType<AIProjectStore["createProject"]>;
      try{
        created=first.createProject({name:"Persistent",purpose:"Local only"},now);
        first.setSourceGrant({projectId:created.id,sourceType:"task",sourceId:taskId,
          canReadLocal:true,canSendRemote:true,expiresAt:null},now);
        first.setActionGrant({projectId:created.id,action:"planning.propose",
          enabled:true,expiresAt:null},now);
      }finally{first.close();}
      const reopened=new AIProjectStore(path);
      try{
        expect(reopened.listProjects()[0]).toMatchObject({id:created.id,name:"Persistent"});
        expect(reopened.listSourceGrants(created.id)[0]).toMatchObject({
          sourceId:taskId,canReadLocal:true,canSendRemote:true,
        });
        expect(reopened.listActionGrants(created.id,now).find(x=>x.action==="planning.propose")?.enabled)
          .toBe(true);
        expect(reopened.auditEvents(created.id).length).toBeGreaterThanOrEqual(3);
      }finally{reopened.close();}
    }finally{rmSync(dir,{recursive:true,force:true});}
  });
  it("enforces expiry bounds, exact schemas and the per-project grant ceiling",()=>{
    const db=store();create(db);
    expect(()=>grant(db,{expiresAt:"2026-11-25T23:59:59.000Z"})).toThrow();
    expect(()=>grant(db,{expiresAt:"2028-01-01T00:00:00.000Z"})).toThrow();
    expect(()=>db.renameProject({id:projectId,name:"Renamed",purpose:"",extra:true},now)).toThrow();
    for(let i=0;i<100;i++){
      const id=String(i+1).padStart(8,"0")+"-ac41-46a1-8a4c-e9308b32b301";
      db.setSourceGrant({projectId,sourceType:"task",sourceId:id,
        canReadLocal:true,canSendRemote:false,expiresAt:null},now);
    }
    expect(()=>db.setSourceGrant({projectId,sourceType:"task",
      sourceId:"fc926d48-ac41-46a1-8a4c-e9308b32b303",
      canReadLocal:true,canSendRemote:false,expiresAt:null},now)).toThrow("100 source grants");
  });
});

describe("application-session permissions",()=>{
  it("allows the current session only, never silently restores replaced durable grants",()=>{
    const dir=mkdtempSync(join(tmpdir(),"study-anchor-permission-session-"));
    const path=join(dir,"projects.sqlite");
    try{
      const first=new AIProjectStore(path), project=first.createProject({name:"Study",purpose:""},now);
      const source={projectId:project.id,sourceType:"task",sourceId:taskId,
        canReadLocal:true,canSendRemote:true,expiresAt:null};
      const action={projectId:project.id,action:"context.analyze",enabled:true,expiresAt:null};
      const different="c6fb5242-3077-4848-9838-393d29b25766";
      try{
        first.setSourceGrant(source,now);first.setActionGrant(action,now);
        first.setSourceGrant({...source,sourceId:different},now);
        expect(first.setSourceGrant({...source,lifetime:"session"},now)).toMatchObject({lifetime:"session"});
        expect(first.setActionGrant({...action,lifetime:"session"},now)).toMatchObject({lifetime:"session"});
        expect(()=>first.authorizeSources(project.id,"task",[taskId],"configured-model",now)).not.toThrow();
        expect(()=>first.authorizeAction(project.id,"context.analyze",now)).not.toThrow();
        expect(first.listSourceGrants(project.id)).toHaveLength(2);
        const separate=new AIProjectStore(path);
        try{
          expect(()=>separate.authorizeSources(project.id,"task",[taskId],"local",now)).toThrow();
          expect(()=>separate.authorizeAction(project.id,"context.analyze",now)).toThrow();
          expect(()=>separate.authorizeSources(project.id,"task",[different],"configured-model",now)).not.toThrow();
        }finally{separate.close();}
      }finally{first.close();}
      const restarted=new AIProjectStore(path);
      try {
        expect(restarted.listSourceGrants(project.id).map(x=>x.sourceId)).toEqual([different]);
        expect(restarted.listActionGrants(project.id).find(x=>x.action==="context.analyze")?.enabled).toBe(false);
      }finally{restarted.close();}
    }finally{rmSync(dir,{recursive:true,force:true});}
  });

  it("rejects ambiguous lifetimes and shuts off session grants on revoke or archive",()=>{
    const db=store(),p=create(db);
    const source={projectId:p.id,sourceType:"task",sourceId:taskId,canReadLocal:true,canSendRemote:false,
      expiresAt:null,lifetime:"session"};
    const action={projectId:p.id,action:"knowledge.answer",enabled:true,expiresAt:null,lifetime:"session"};
    expect(()=>db.setSourceGrant({...source,expiresAt:"2026-11-27T00:00:00.000Z"},now)).toThrow("Session permission");
    expect(()=>db.setActionGrant({...action,enabled:false},now)).toThrow("Session permission");
    db.setActionGrant(action,now);db.setSourceGrant(source,now);
    expect(()=>db.authorizeSources(p.id,"task",[taskId],"configured-model",now)).toThrow();
    expect(db.revokeSourceGrant({projectId:p.id,sourceType:"task",sourceId:taskId},now)).toEqual({revoked:true});
    expect(()=>db.authorizeSources(p.id,"task",[taskId],"local",now)).toThrow();
    db.setSourceGrant(source,now);
    db.archiveProject(p.id,now);
    expect(db.listSourceGrants(p.id)).toEqual([]);
    expect(db.listActionGrants(p.id).every(x=>!x.enabled)).toBe(true);
  });
});
