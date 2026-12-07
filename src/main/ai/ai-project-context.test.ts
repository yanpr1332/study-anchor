import {describe,it,expect,vi,afterEach} from "vitest";
import {LocalStore} from "../local-store";
import {AIProjectStore} from "./ai-project-store";
import {AIProjectContextCoordinator,contextSnapshots,estimateContextTokens} from "./ai-project-context";
import type {LocalTask} from "../../shared/local-model";
import type {MailRecord} from "../../shared/mail-model";
import type {KnowledgeDocument,KnowledgePassage,KnowledgeSearchHit} from "../../shared/knowledge-model";
import {parseContextPrepare} from "../../shared/ai-project-context-model";
import type {AIApprovalScope} from "./ai-service";
import {ProjectCalendarBlocks} from "./project-calendar-blocks";
import {ProjectTeamTasks} from "./project-team-tasks";
const now=new Date("2026-11-30T00:00:00.000Z");
const approvalId="a42e9abc-42e9-4a2e-8b7c-a42e9a42e9a4";
const task:LocalTask={id:"ec926d48-ac41-46a1-8a4c-e9308b32b302",title:"Personal revision",
  description:"PRIVATE-DESCRIPTION",dueDate:"2026-12-01",priority:"high",completed:false,
  createdAt:now.toISOString(),updatedAt:now.toISOString(),source:null,visible:true,hiddenAt:null,retentionExpiresAt:null};
const scope={origin:"https://canvas.example.edu",accountId:12};
const canvas:LocalTask={...task,id:"ec926d48-ac41-46a1-8a4c-e9308b32b303",title:"Canvas assignment",
  source:{provider:"canvas",instanceUrl:scope.origin,accountId:12,courseId:4,assignmentId:5,sourceUrl:"https://private.example.edu",lastSyncedAt:now.toISOString()}};
const mail:MailRecord={account:"student@example.edu",uid:1,uidValidity:2,from:"private-sender@example.edu",
  subject:"Office hours update",date:"2026-11-29T00:00:00.000Z",messageId:"<private>",receivedAt:now.toISOString()};
const document:KnowledgeDocument={id:"fc926d48-ac41-46a1-8a4c-e9308b32b309",title:"Linear algebra notes",
  format:"markdown",contentHash:"a".repeat(64),byteLength:800,chunkCount:1,importedAt:now.toISOString(),
  updatedAt:now.toISOString(),revision:1,pageCount:null};
const passage:KnowledgePassage={documentId:document.id,documentTitle:document.title,revision:1,
  ordinal:0,pageNumber:4,body:"Spectral decomposition expresses a symmetric matrix using orthogonal eigenvectors."};
const hit:KnowledgeSearchHit={documentId:document.id,documentTitle:document.title,documentRevision:1,
  ordinal:0,excerpt:"Spectral decomposition expresses a symmetric matrix",pageNumber:4,matchType:"exact"};
const stores:Array<AIProjectStore|LocalStore>=[];
const coordinators:AIProjectContextCoordinator[]=[];
afterEach(()=>{while(coordinators.length)coordinators.pop()!.cancel();while(stores.length)stores.pop()!.close();});
function setup(externalBlocks?:()=>ReturnType<ProjectCalendarBlocks["list"]>,team?:ProjectTeamTasks){
  const projects=new AIProjectStore(":memory:"),local=new LocalStore(":memory:");stores.push(projects,local);
  let clock=now;
  const createLocalTask=vi.fn((input:unknown)=>local.createTask(input));
  const project=projects.createProject({name:"Coursework",purpose:""},now);
  let documents=[document];
  let body="The lab report is due on December 3. Please bring your draft.";
  let snapshots=contextSnapshots([task,canvas],scope,[mail],mail.account,documents);
  const snapshot=vi.fn(()=>snapshots);
  const prepare=vi.fn((prompt:string,_now?:Date,_scope?:AIApprovalScope)=>({approvalId,prompt,provider:"openai" as const,
    model:"gpt-4.1-mini",endpointLabel:"openai",expiresAt:new Date((_now??now).getTime()+120_000).toISOString(),maxOutputTokens:512}));
  const response={text:JSON.stringify({status:"answered",answer:"Review the assignment",citations:["E1","E2"]}),
    model:"gpt-4.1-mini",usage:{inputTokens:10,outputTokens:10},createdAt:now.toISOString()};
  const confirm=vi.fn(async(_id:string,_now?:Date,verify?:()=>void,_scope?:AIApprovalScope)=>{verify?.();return response;});
  const readMailBody=vi.fn(async(_record:MailRecord)=>body);
  const knowledge={listDocuments:vi.fn(()=>documents),getPassage:vi.fn((_id:unknown,_ordinal:unknown)=>passage)};
  const search=vi.fn(async(_query:string,ids:readonly string[])=>ids.includes(document.id)?[hit]:[]);
  const coordinator=new AIProjectContextCoordinator({prepare,confirm},projects,snapshot,()=>clock,
    {readMailBody,knowledge,search,createLocalTask,externalBlocks,teamTasks:()=>team?.list()??[],
      verifyTeamTasks:team?(ids=>team.verify(ids)):undefined});
  coordinators.push(coordinator);
  const keys=snapshots.map(({sourceType,sourceId})=>({sourceType,sourceId}));
  const enable=()=>projects.setActionGrant({projectId:project.id,action:"context.analyze",enabled:true,expiresAt:null},now);
  const grant=(i:number,remote=true)=>projects.setSourceGrant({projectId:project.id,...keys[i],canReadLocal:true,canSendRemote:remote,expiresAt:null},now);
  const request={projectId:project.id,sources:[keys[1],keys[2]],question:"What should I review?"};
  return {projects,project,coordinator,snapshot,prepare,confirm,response,keys,enable,grant,request,
    readMailBody,knowledge,search,createLocalTask,local,advance:(ms:number)=>{clock=new Date(clock.getTime()+ms);},
    replace:(next:typeof snapshots)=>{snapshots=next;},
    replaceDocuments:(next:KnowledgeDocument[])=>{documents=next;snapshots=contextSnapshots([task,canvas],scope,[mail],mail.account,documents);}};
}
describe("project context analysis",()=>{
  it("binds cached sources to current connector accounts and mailbox identities",()=>{
    const a=contextSnapshots([task,canvas],scope,[mail],mail.account);
    expect(a).toHaveLength(4);
    expect(contextSnapshots([task,canvas],{...scope,accountId:99},[mail],"other@example.edu")).toHaveLength(1);
    expect(contextSnapshots([canvas],null,[mail],null)).toEqual([]);
    const b=contextSnapshots([],null,[{...mail,uidValidity:3}],mail.account);
    expect(b[0].sourceId).not.toBe(a[2].sourceId);
    expect(contextSnapshots([],null,[{...mail,account:"other@example.edu"}],"other@example.edu")[0].sourceId).not.toBe(a[2].sourceId);
  });
  it("uses only selected dual-authorized summaries and authoritative citation labels",async()=>{
    const f=setup();f.grant(1);f.grant(2);f.enable();
    const preview=await f.coordinator.prepare(f.request);
    expect(preview.prompt).toContain("Canvas assignment");expect(preview.prompt).toContain("Office hours update");
    for(const secret of ["Personal revision","PRIVATE-DESCRIPTION","private-sender","student@example.edu","private.example.edu","<private>"])
      expect(preview.prompt).not.toContain(secret);
    expect(f.confirm).not.toHaveBeenCalled();
    const accepted=await f.coordinator.confirm(approvalId);
    expect(accepted.citations.map(x=>x.sourceType)).toEqual(["canvas-assignment","mail-header"]);
    expect(f.confirm).toHaveBeenCalledWith(approvalId,now,expect.any(Function),"project-context");
  });
  it("denies missing action, partial consent, wrong project and extra renderer fields before reading sources",async()=>{
    const f=setup();f.grant(1);f.grant(2,false);
    await expect(f.coordinator.prepare(f.request)).rejects.toThrow("context.analyze");
    f.enable();await expect(f.coordinator.prepare(f.request)).rejects.toThrow("configured model endpoint transmission");
    await expect(f.coordinator.prepare({...f.request,prompt:"fake"})).rejects.toThrow();
    await expect(f.coordinator.prepare({...f.request,sources:[f.keys[1],f.keys[1]]})).rejects.toThrow("Duplicate");
    const other=f.projects.createProject({name:"Other",purpose:""},now);
    await expect(f.coordinator.prepare({...f.request,projectId:other.id})).rejects.toThrow();
    expect(f.snapshot).not.toHaveBeenCalled();expect(f.prepare).not.toHaveBeenCalled();
  });
  it("rejects a changed mailbox or assignment before network confirmation",async()=>{
    const f=setup();f.grant(1);f.grant(2);f.enable();await f.coordinator.prepare(f.request);
    f.replace(contextSnapshots([task,canvas],scope,[{...mail,uidValidity:5}],mail.account));
    await expect(f.coordinator.confirm(approvalId)).rejects.toThrow("no longer available");
    expect(f.confirm).not.toHaveBeenCalled();
  });
  it("removes excluded inbox headers and bodies from the catalog and rejects prepared evidence",async()=>{
    const f=setup();f.grant(1);f.grant(2);f.enable();
    await f.coordinator.prepare(f.request);
    f.replace(contextSnapshots([task,canvas],scope,[mail],null));
    expect(f.coordinator.catalog().map(source=>source.sourceType)).toEqual(["task","canvas-assignment"]);
    await expect(f.coordinator.confirm(approvalId)).rejects.toThrow("no longer available");
    expect(f.confirm).not.toHaveBeenCalled();
    expect(f.readMailBody).not.toHaveBeenCalled();
  });
  it("checks revocation after credential resolution immediately before network I/O",async()=>{
    const f=setup();f.grant(1);f.grant(2);f.enable();await f.coordinator.prepare(f.request);
    f.confirm.mockImplementationOnce(async(_id,_now,verify)=>{
      f.projects.revokeSourceGrant({projectId:f.project.id,...f.keys[2]},now);
      verify?.();return f.response;
    });
    await expect(f.coordinator.confirm(approvalId)).rejects.toThrow("local reading");
  });
  it("suppresses results when cancellation or source change occurs during the provider request",async()=>{
    const f=setup();f.grant(1);f.grant(2);f.enable();await f.coordinator.prepare(f.request);
    f.confirm.mockImplementationOnce(async(_id,_now,verify)=>{verify?.();f.coordinator.cancel();return f.response;});
    await expect(f.coordinator.confirm(approvalId)).rejects.toThrow("no result returned");
    await f.coordinator.prepare(f.request);
    f.confirm.mockImplementationOnce(async(_id,_now,verify)=>{
      verify?.();f.replace(contextSnapshots([task,{...canvas,title:"Changed"}],scope,[mail],mail.account));return f.response;
    });
    await expect(f.coordinator.confirm(approvalId)).rejects.toThrow("no result returned");
  });
  it("requires a separate mail-body grant and includes only the approved plain-text body",async()=>{
    const f=setup();f.grant(2);f.enable();
    await expect(f.coordinator.prepare({...f.request,sources:[f.keys[3]]})).rejects.toThrow("local reading");
    expect(f.readMailBody).not.toHaveBeenCalled();
    f.grant(3);
    const preview=await f.coordinator.prepare({...f.request,sources:[f.keys[3]]});
    expect(f.readMailBody).toHaveBeenCalledTimes(1);
    expect(preview.prompt).toContain("lab report is due on December 3");
    expect(preview.prompt).not.toContain("private-sender@example.edu");
    expect(preview.prompt).not.toContain("student@example.edu");
    f.confirm.mockResolvedValueOnce({...f.response,text:JSON.stringify({status:"answered",answer:"Check the report",citations:["E1"]})});
    const accepted=await f.coordinator.confirm(approvalId);
    expect(accepted.citations[0]).toMatchObject({sourceType:"mail-body",excerpt:"The lab report is due on December 3. Please bring your draft."});
  });
  it("cancels an in-flight body read without creating a provider approval",async()=>{
    const f=setup();f.grant(3);f.enable();
    f.readMailBody.mockImplementationOnce(async()=>{f.coordinator.cancel();return "Private body";});
    await expect(f.coordinator.prepare({...f.request,sources:[f.keys[3]]})).rejects.toThrow("canceled or replaced");
    expect(f.prepare).not.toHaveBeenCalled();
  });
  it("retrieves only selected knowledge documents and returns locally resolved page citations",async()=>{
    const f=setup();f.grant(4);f.enable();
    const preview=await f.coordinator.prepare({...f.request,sources:[f.keys[4]]});
    expect(f.search).toHaveBeenCalledWith("What should I review?",[document.id]);
    expect(preview.prompt).toContain("Spectral decomposition expresses a symmetric matrix");
    f.confirm.mockResolvedValueOnce({...f.response,text:JSON.stringify({status:"answered",answer:"Use the eigenbasis",citations:["E1"]})});
    const accepted=await f.coordinator.confirm(approvalId);
    expect(accepted.citations[0]).toMatchObject({sourceType:"knowledge-document",documentRevision:1,
      ordinal:0,pageNumber:4,title:document.title,excerpt:hit.excerpt});
  });
  it("invalidates a knowledge preview when the selected document revision changes",async()=>{
    const f=setup();f.grant(4);f.enable();
    await f.coordinator.prepare({...f.request,sources:[f.keys[4]]});
    f.replaceDocuments([{...document,revision:2,contentHash:"b".repeat(64)}]);
    await expect(f.coordinator.confirm(approvalId)).rejects.toThrow("changed; review again");
    expect(f.confirm).not.toHaveBeenCalled();
  });
  it("enforces body/document source caps and forbids selecting both a mail header and its body",()=>{
    const projectId="dc926d48-ac41-46a1-8a4c-e9308b32b301";
    const mailId="ec926d48-ac41-46a1-8a4c-e9308b32b302";
    expect(()=>parseContextPrepare({projectId,question:"Q",sources:[
      {sourceType:"mail-header",sourceId:mailId},{sourceType:"mail-body",sourceId:mailId},
    ]})).toThrow("either a mail header");
    const ids=["ec926d48-ac41-46a1-8a4c-e9308b32b302","ec926d48-ac41-46a1-8a4c-e9308b32b303","ec926d48-ac41-46a1-8a4c-e9308b32b304","ec926d48-ac41-46a1-8a4c-e9308b32b305"];
    expect(()=>parseContextPrepare({projectId,question:"Q",sources:ids.slice(0,3).map(sourceId=>({sourceType:"mail-body",sourceId}))})).toThrow("at most 2");
    expect(()=>parseContextPrepare({projectId,question:"Q",sources:ids.map(sourceId=>({sourceType:"knowledge-document",sourceId}))})).toThrow("at most 3");
  });
  it("uses a conservative input-token estimate for mixed English and CJK prompts",()=>{
    expect(estimateContextTokens("x".repeat(3500))).toBe(1000);
    expect(estimateContextTokens("中".repeat(6001))).toBeGreaterThan(5000);
  });
  it("rejects invented citations and consumes approval only once",async()=>{
    const f=setup();f.grant(1);f.grant(2);f.enable();await f.coordinator.prepare(f.request);
    f.confirm.mockResolvedValueOnce({...f.response,text:JSON.stringify({status:"answered",answer:"Fake",citations:["E6"]})});
    await expect(f.coordinator.confirm(approvalId)).rejects.toThrow("citation validation failed");
    await expect(f.coordinator.confirm(approvalId)).rejects.toThrow("expired");
  });
});

describe("anonymous external calendar ranges for one-time context analysis",()=>{
  it("keeps external events out of normal grants and prompt contents except the selected ranges",async()=>{
    const shelf=new ProjectCalendarBlocks(),fixture=setup(()=>shelf.list());
    let active=true;
    await shelf.load([async()=>({provider:"Outlook",isCurrent:()=>active,events:[
      {start:"2026-12-02",end:"2026-12-03",allDay:true},
      {start:"2026-12-07T10:00:00.000Z",end:"2026-12-07T11:00:00.000Z",allDay:false},
    ]})]);
    const [selected]=shelf.list();
    const {sourceType,sourceId}=selected;
    expect(fixture.coordinator.catalog().some(x=>x.sourceType==="external-calendar-block")).toBe(false);
    expect(fixture.coordinator.catalog(true)).toContainEqual(expect.objectContaining({sourceType,sourceId}));
    const ordinary={projectId:fixture.project.id,sources:[{sourceType,sourceId}],question:"How should I plan?"};
    await expect(fixture.coordinator.prepare(ordinary)).rejects.toThrow("Invalid context source");
    const permit={owner:7,current:()=>true,approve:async()=>true};
    const preview=await fixture.coordinator.prepare({...ordinary,singleRequest:true},permit);
    expect(preview.prompt).toContain('"start":"2026-12-02","end":"2026-12-03","allDay":true');
    for(const other of ["2026-12-07T10:00","Office hours update","Linear algebra notes",sourceId])
      expect(preview.prompt).not.toContain(other);
    active=false;
    await expect(fixture.coordinator.confirm(approvalId,7)).rejects.toThrow("no longer available");
    expect(fixture.confirm).not.toHaveBeenCalled();
    expect(fixture.projects.listSourceGrants(fixture.project.id)).toEqual([]);
  });

  it("fails closed when a pending load is cleared, and retires all opaque IDs after expiry",async()=>{
    let ms=0;
    const shelf=new ProjectCalendarBlocks(()=>ms);
    const types=[{start:"2026-12-02",end:"2026-12-03",allDay:true}];
    const value={provider:"Google" as const,events:types,isCurrent:()=>true};
    let resolve!:(v:typeof value)=>void;
    const reading=shelf.load([()=>new Promise(r=>{resolve=r;})]);
    const rejected=expect(reading).rejects.toThrow("过期或权限变化");
    shelf.clear();resolve(value);
    await rejected;
    expect(shelf.list()).toEqual([]);
    await shelf.load([async()=>value]);
    const id=shelf.list()[0].sourceId;
    ms=5*60_000;
    expect(shelf.list()).toEqual([]);
    await shelf.load([async()=>value]);
    expect(shelf.list()[0].sourceId).not.toBe(id);
  });
});

describe("one-time assigned team task status",()=>{
  async function fixture(){
    const row={id:"a1ccf905-1bbb-4fb2-9eeb-d3781a46c29a",title:"PRIVATE_TEAM_TITLE",dueDate:"2026-12-09",completed:false};
    const excluded={...row,id:"a1ccf905-1bbb-4fb2-9eeb-d3781a46c29b",title:"Excluded task",dueDate:"2026-12-19"};
    let live=true,modified=false;
    const read=vi.fn(async()=>live?[{...row,completed:modified}]:[]);
    const team=new ProjectTeamTasks({aiAssignedTaskScope:async()=>({rows:[row,excluded],read,isCurrent:()=>true})});
    await team.load("fixture");
    const f=setup(undefined,team),{sourceType,sourceId}=team.list()[0];
    const req={projectId:f.project.id,question:"Plan the coming week.",sources:[{sourceType,sourceId}],singleRequest:true};
    const consent={owner:7,current:()=>true,approve:vi.fn(async()=>true)};
    const preview=await f.coordinator.prepare(req,consent);
    return {f,team,preview,consent,read,row,deny:()=>{live=false;},modify:()=>{modified=true;}};
  }
  it("omits titles and IDs from the prompt and rechecks only selected IDs before dispatch",async()=>{
    const {f,preview,consent,read,row}=await fixture();
    expect(preview.prompt).toContain('"title":"小组任务","dueDate":"2026-12-09","completed":false');
    expect(preview.prompt).not.toMatch(/PRIVATE_TEAM_TITLE|2026-12-19|d3781a46c29a/);
    expect(f.coordinator.catalog().some(x=>x.sourceType==="team-task-window")).toBe(false);
    expect(consent.approve).toHaveBeenCalledWith(f.project.id,[expect.objectContaining({title:row.title})]);
    let shipped=false;
    f.confirm.mockImplementationOnce(async(_id,_now,validate)=>{
      await validate?.();shipped=true;
      return {...f.response,text:'{"status":"answered","answer":"Prioritize by the date","citations":["E1"]}'};
    });
    const answer=await f.coordinator.confirm(approvalId,7);
    expect(shipped).toBe(true);
    expect(read.mock.calls).toEqual([[[row.id]],[[row.id]],[[row.id]]]);
    expect(answer.citations[0].title).toBe(row.title);
  });
  it("fails closed if the selected task or membership changes between preview and provider dispatch",async()=>{
    for(const change of ["deny","modify"] as const){
      const fixtureData=await fixture(),{f,team}=fixtureData;
      let shipped=false;
      f.confirm.mockImplementationOnce(async(_id,_now,validate)=>{await validate?.();shipped=true;return f.response;});
      fixtureData[change]();
      await expect(f.coordinator.confirm(approvalId,7)).rejects.toThrow("不再有权访问");
      expect(shipped).toBe(false);
      expect(team.list()).toEqual([]);
    }
  });
});

describe("explicit local task review",()=>{
  async function candidates(){
    const f=setup();f.grant(1);f.grant(2);f.enable();
    const preview=await f.coordinator.prepare({...f.request,includeTaskCandidates:true});
    expect(preview.prompt).toContain("taskCandidates");
    f.confirm.mockResolvedValueOnce({...f.response,text:JSON.stringify({
      status:"answered",answer:"Check the requirements",citations:["E1","E2"],
      taskCandidates:[{title:"Ask about the report",citations:["E2"]}],
    })});
    const result=await f.coordinator.confirm(approvalId);
    expect(result.taskCandidates[0]).toMatchObject({title:"Ask about the report",citationIds:["E2"]});
    const input={projectId:f.project.id,candidateId:result.taskCandidates[0].candidateId,
      title:"Ask about the report rubric",dueDate:"2026-12-04",priority:"high"};
    return {...f,input};
  }
  const approve=async()=>true;
  it("does not write during provider analysis; creates exactly one edited personal task after explicit confirmation",async()=>{
    const f=await candidates();
    expect(f.local.listTasks()).toEqual([]);
    expect(f.createLocalTask).not.toHaveBeenCalled();
    await expect(f.coordinator.createTask({...f.input,confirmed:true},approve)).rejects.toThrow("Invalid project task");
    await expect(f.coordinator.createTask(f.input,async()=>false)).resolves.toBeNull();
    expect(f.createLocalTask).not.toHaveBeenCalled();
    await expect(f.coordinator.createTask({...f.input,dueDate:"2026-02-30"},approve)).rejects.toThrow("due date");
    await expect(f.coordinator.createTask({...f.input,description:"do not accept"},approve)).rejects.toThrow();
    const result=await f.coordinator.createTask(f.input,approve);
    expect(f.local.listTasks()).toEqual([result]);
    expect(result).toMatchObject({title:f.input.title,dueDate:f.input.dueDate,priority:"high",
      description:"",visible:true,source:null,completed:false});
    await expect(f.coordinator.createTask(f.input,approve)).rejects.toThrow("already created");
    expect(f.createLocalTask).toHaveBeenCalledTimes(1);
    expect(f.confirm).toHaveBeenCalledTimes(1);
  });
  it("rejects a mismatched project and a revoked source without saving",async()=>{
    const f=await candidates();
    const other=f.projects.createProject({name:"Other",purpose:""},now);
    await expect(f.coordinator.createTask({...f.input,projectId:other.id},approve)).rejects.toThrow("another analysis");
    f.projects.revokeSourceGrant({projectId:f.project.id,...f.keys[2]},now);
    await expect(f.coordinator.createTask(f.input,approve)).rejects.toThrow("local reading");
    expect(f.createLocalTask).not.toHaveBeenCalled();
  });
  it("expires candidates and invalidates them when canceled or replaced",async()=>{
    const expired=await candidates();
    expired.advance(15*60*1000);
    await expect(expired.coordinator.createTask(expired.input,approve)).rejects.toThrow("expired");
    const canceled=await candidates();
    canceled.coordinator.cancel();
    await expect(canceled.coordinator.createTask(canceled.input,approve)).rejects.toThrow("expired");
    const replaced=await candidates();
    await replaced.coordinator.prepare(replaced.request);
    await expect(replaced.coordinator.createTask(replaced.input,approve)).rejects.toThrow("expired");
  });
  it("rechecks permissions after the native confirmation and rejects overlapping dialogs",async()=>{
    const f=await candidates();
    let reply!:(value:boolean)=>void;
    const pending=f.coordinator.createTask(f.input,()=>new Promise<boolean>(resolve=>{reply=resolve;}));
    await expect(f.coordinator.createTask(f.input,approve)).rejects.toThrow("open task confirmation");
    f.projects.revokeSourceGrant({projectId:f.project.id,...f.keys[2]},now);
    reply(true);
    await expect(pending).rejects.toThrow("local reading");
    expect(f.createLocalTask).not.toHaveBeenCalled();
  });
  it.each([
    [{title:"Unknown reference",citations:["E6"]}],
    [{title:"Unexpected fields",citations:["E1"],dueDate:"2026-12-04"}],
    [{title:"Repeated",citations:["E1"]},{title:" repeated ",citations:["E1"]}],
    [{title:"Malicious controls\nnext instruction",citations:["E1"]}],
  ].map(taskCandidates=>({taskCandidates})))("rejects malformed provider candidate list %#",async({taskCandidates})=>{
    const f=setup();f.grant(1);f.grant(2);f.enable();
    await f.coordinator.prepare({...f.request,includeTaskCandidates:true});
    f.confirm.mockResolvedValueOnce({...f.response,text:JSON.stringify({
      status:"answered",answer:"Review",citations:["E1"],taskCandidates,
    })});
    await expect(f.coordinator.confirm(approvalId)).rejects.toThrow("validation failed");
    expect(f.createLocalTask).not.toHaveBeenCalled();
  });
});

describe("explicit manual calendar scope",()=>{
  const event={id:"ec926d48-ac41-46a1-8a4c-e9308b32b399",title:"Exam preparation",
    day:"2026-12-02",startMinute:735,durationMinutes:45,createdAt:now.toISOString(),
    details:{location:"PRIVATE_ROOM",notes:"PRIVATE_NOTES"},sourceUid:"PRIVATE_ID"};
  const make=(e=event)=>contextSnapshots([],null,[],null,[],[e]);
  it("requires both permissions and previews only selected local civil time and title",async()=>{
    const f=setup();f.enable();f.replace(make());
    const {sourceType,sourceId}=make()[0];
    const request={...f.request,sources:[{sourceType,sourceId}]};
    const input={projectId:f.project.id,sourceType,sourceId,canReadLocal:true,canSendRemote:false,expiresAt:null};
    await expect(f.coordinator.prepare(request)).rejects.toThrow();
    f.projects.setSourceGrant(input,now);
    await expect(f.coordinator.prepare(request)).rejects.toThrow("transmission");
    f.projects.setSourceGrant({...input,canSendRemote:true},now);
    const preview=await f.coordinator.prepare(request);
    expect(preview.prompt).toContain('"kind":"manual-calendar-event","title":"Exam preparation","localDay":"2026-12-02","startMinute":735,"durationMinutes":45');
    for(const secret of ["PRIVATE_ROOM","PRIVATE_NOTES","PRIVATE_ID",event.id,"dueDate"])
      expect(preview.prompt).not.toContain(secret);
    f.confirm.mockResolvedValueOnce({...f.response,text:JSON.stringify({status:"answered",answer:"Review after the event.",citations:["E1"]})});
    expect((await f.coordinator.confirm(approvalId)).citations[0]).toMatchObject({
      sourceType,title:event.title,calendarTime:{startMinute:735,durationMinutes:45},
    });
  });

  it("invalidates a changed or revoked occurrence before the model call",async()=>{
    const f=setup();f.enable();f.replace(make());
    const {sourceType,sourceId}=make()[0];
    const request={...f.request,sources:[{sourceType,sourceId}]};
    f.projects.setSourceGrant({projectId:f.project.id,sourceType,sourceId,
      canReadLocal:true,canSendRemote:true,expiresAt:null},now);
    await f.coordinator.prepare(request);
    f.replace(make({...event,startMinute:800}));
    await expect(f.coordinator.confirm(approvalId)).rejects.toThrow("changed");
    await f.coordinator.prepare(request);
    f.projects.revokeSourceGrant({projectId:f.project.id,sourceType,sourceId},now);
    await expect(f.coordinator.confirm(approvalId)).rejects.toThrow();
    expect(f.confirm).not.toHaveBeenCalled();
  });

  it("permits one confirmation from the original window without creating or extending grants",async()=>{
    const f=setup();f.replace(contextSnapshots([task],null,[],null,[],[event]));
    f.grant(0,false);
    const old=f.projects.listSourceGrants(f.project.id);
    const request={...f.request,sources:[f.keys[0],make()[0]].map(({sourceType,sourceId})=>({sourceType,sourceId})),
      singleRequest:true};
    const approve=vi.fn(async()=>true);
    const p=await f.coordinator.prepare(request,{owner:7,current:()=>true,approve});
    expect(approve).toHaveBeenCalledWith(f.project.id,[expect.objectContaining({title:task.title}),expect.objectContaining({title:event.title})]);
    expect(p.prompt).toContain(event.title);
    for(const value of [task.description,"PRIVATE_ROOM","PRIVATE_NOTES","PRIVATE_ID",task.id,event.id,mail.subject])
      expect(p.prompt).not.toContain(value);
    await expect(f.coordinator.confirm(approvalId,8)).rejects.toThrow("expired or was replaced");
    expect(f.confirm).not.toHaveBeenCalled();
    const result=await f.coordinator.confirm(approvalId,7);
    expect(result.citations).toHaveLength(2);
    expect(result.taskCandidates).toEqual([]);
    await expect(f.coordinator.confirm(approvalId,7)).rejects.toThrow("expired or was replaced");
    expect(f.confirm).toHaveBeenCalledTimes(1);
    expect(f.projects.listSourceGrants(f.project.id)).toEqual(old);
    expect(f.projects.listActionGrants(f.project.id).find(x=>x.action==="context.analyze")?.enabled).toBe(false);
    const entries=f.projects.auditEvents(f.project.id).filter(x=>x.kind==="context.once");
    expect(entries.map(x=>x.destination).sort()).toEqual(["configured-model","local"]);
    expect(entries.every(x=>x.sourceId===null&&x.sourceType===null)).toBe(true);
    await expect(f.coordinator.prepare({...request,singleRequest:undefined})).rejects.toThrow();
    const {singleRequest:_single,...ordinary}=request;
    await expect(f.coordinator.prepare(ordinary)).rejects.toThrow("context.analyze");
  });

  it("does not read connectors or open permission UI for invalid one-off sources or actions",async()=>{
    const f=setup(),approve=vi.fn(async()=>true);
    const consent={owner:7,current:()=>true,approve};
    const request={...f.request, singleRequest:true};
    await expect(f.coordinator.prepare(request,consent)).rejects.toThrow("只支持个人任务");
    await expect(f.coordinator.prepare({...request,sources:[f.keys[0]],includeTaskCandidates:true},consent))
      .rejects.toThrow("不生成任务候选");
    await expect(f.coordinator.prepare({...request,sources:[f.keys[0]]})).rejects.toThrow("系统确认");
    expect(approve).not.toHaveBeenCalled();
    expect(f.readMailBody).not.toHaveBeenCalled();
    expect(f.search).not.toHaveBeenCalled();
    expect(f.prepare).not.toHaveBeenCalled();
  });

  it("fails closed on consent denial, changing selected evidence, expiry and archive",async()=>{
    const f=setup(),{sourceType,sourceId}=make()[0];
    const request={...f.request, sources:[{sourceType,sourceId}],singleRequest:true};
    f.replace(make());
    await expect(f.coordinator.prepare(request,{owner:7,current:()=>true,approve:async()=>false})).rejects.toThrow("取消");
    await expect(f.coordinator.prepare(request,{owner:7,current:()=>true,approve:async()=>{
      f.replace(make({...event,startMinute:event.startMinute+5}));return true;
    }})).rejects.toThrow("changed");
    expect(f.prepare).not.toHaveBeenCalled();
    let open=true;
    const consent={owner:7,current:()=>open,approve:async()=>true};
    await f.coordinator.prepare(request,consent);
    open=false;
    await expect(f.coordinator.confirm(approvalId,7)).rejects.toThrow("已失效");
    open=true;
    await f.coordinator.prepare(request,consent);
    f.advance(120_001);
    await expect(f.coordinator.confirm(approvalId,7)).rejects.toThrow("已失效");
    await f.coordinator.prepare(request,consent);
    f.projects.archiveProject(f.project.id,now);
    await expect(f.coordinator.confirm(approvalId,7)).rejects.toThrow("已失效");
    expect(f.confirm).not.toHaveBeenCalled();
  });
});
