import {describe,it,expect,vi,afterEach} from "vitest";
import {AIProjectStore} from "./ai-project-store";
import {AIProjectContextCoordinator,contextSnapshots} from "./ai-project-context";
import type {LocalTask} from "../../shared/local-model";
import type {MailRecord} from "../../shared/mail-model";
import type {AIApprovalScope} from "./ai-service";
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
const stores:AIProjectStore[]=[];
afterEach(()=>{while(stores.length)stores.pop()!.close();});
function setup(){
  const projects=new AIProjectStore(":memory:");stores.push(projects);
  const project=projects.createProject({name:"Coursework",purpose:""},now);
  let snapshots=contextSnapshots([task,canvas],scope,[mail],mail.account);
  const snapshot=vi.fn(()=>snapshots);
  const prepare=vi.fn((prompt:string,_now?:Date,_scope?:AIApprovalScope)=>({approvalId,prompt,provider:"openai" as const,
    model:"gpt-4.1-mini",endpointLabel:"openai",expiresAt:now.toISOString(),maxOutputTokens:512}));
  const response={text:JSON.stringify({status:"answered",answer:"Review the assignment",citations:["E1","E2"]}),
    model:"gpt-4.1-mini",usage:{inputTokens:10,outputTokens:10},createdAt:now.toISOString()};
  const confirm=vi.fn(async(_id:string,_now?:Date,verify?:()=>void,_scope?:AIApprovalScope)=>{verify?.();return response;});
  const coordinator=new AIProjectContextCoordinator({prepare,confirm},projects,snapshot,()=>now);
  const keys=snapshots.map(({sourceType,sourceId})=>({sourceType,sourceId}));
  const enable=()=>projects.setActionGrant({projectId:project.id,action:"context.analyze",enabled:true,expiresAt:null},now);
  const grant=(i:number,remote=true)=>projects.setSourceGrant({projectId:project.id,...keys[i],canReadLocal:true,canSendRemote:remote,expiresAt:null},now);
  const request={projectId:project.id,sources:[keys[1],keys[2]],question:"What should I review?"};
  return {projects,project,coordinator,snapshot,prepare,confirm,response,keys,enable,grant,request,
    replace:(next:typeof snapshots)=>{snapshots=next;}};
}
describe("project context analysis",()=>{
  it("binds cached sources to current connector accounts and mailbox identities",()=>{
    const a=contextSnapshots([task,canvas],scope,[mail],mail.account);
    expect(a).toHaveLength(3);
    expect(contextSnapshots([task,canvas],{...scope,accountId:99},[mail],"other@example.edu")).toHaveLength(1);
    expect(contextSnapshots([canvas],null,[mail],null)).toEqual([]);
    const b=contextSnapshots([],null,[{...mail,uidValidity:3}],mail.account);
    expect(b[0].sourceId).not.toBe(a[2].sourceId);
    expect(contextSnapshots([],null,[{...mail,account:"other@example.edu"}],"other@example.edu")[0].sourceId).not.toBe(a[2].sourceId);
  });
  it("uses only selected dual-authorized summaries and authoritative citation labels",async()=>{
    const f=setup();f.grant(1);f.grant(2);f.enable();
    const preview=f.coordinator.prepare(f.request);
    expect(preview.prompt).toContain("Canvas assignment");expect(preview.prompt).toContain("Office hours update");
    for(const secret of ["Personal revision","PRIVATE-DESCRIPTION","private-sender","student@example.edu","private.example.edu","<private>"])
      expect(preview.prompt).not.toContain(secret);
    expect(f.confirm).not.toHaveBeenCalled();
    const accepted=await f.coordinator.confirm(approvalId);
    expect(accepted.citations.map(x=>x.sourceType)).toEqual(["canvas-assignment","mail-header"]);
    expect(f.confirm).toHaveBeenCalledWith(approvalId,now,expect.any(Function),"project-context");
  });
  it("denies missing action, partial consent, wrong project and extra renderer fields before reading sources",()=>{
    const f=setup();f.grant(1);f.grant(2,false);
    expect(()=>f.coordinator.prepare(f.request)).toThrow("context.analyze");
    f.enable();expect(()=>f.coordinator.prepare(f.request)).toThrow("configured model endpoint transmission");
    expect(()=>f.coordinator.prepare({...f.request,prompt:"fake"})).toThrow();
    expect(()=>f.coordinator.prepare({...f.request,sources:[f.keys[1],f.keys[1]]})).toThrow("Duplicate");
    const other=f.projects.createProject({name:"Other",purpose:""},now);
    expect(()=>f.coordinator.prepare({...f.request,projectId:other.id})).toThrow();
    expect(f.snapshot).not.toHaveBeenCalled();expect(f.prepare).not.toHaveBeenCalled();
  });
  it("rejects a changed mailbox or assignment before network confirmation",async()=>{
    const f=setup();f.grant(1);f.grant(2);f.enable();f.coordinator.prepare(f.request);
    f.replace(contextSnapshots([task,canvas],scope,[{...mail,uidValidity:5}],mail.account));
    await expect(f.coordinator.confirm(approvalId)).rejects.toThrow("no longer available");
    expect(f.confirm).not.toHaveBeenCalled();
  });
  it("checks revocation after credential resolution immediately before network I/O",async()=>{
    const f=setup();f.grant(1);f.grant(2);f.enable();f.coordinator.prepare(f.request);
    f.confirm.mockImplementationOnce(async(_id,_now,verify)=>{
      f.projects.revokeSourceGrant({projectId:f.project.id,...f.keys[2]},now);
      verify?.();return f.response;
    });
    await expect(f.coordinator.confirm(approvalId)).rejects.toThrow("local reading");
  });
  it("suppresses results when cancellation or source change occurs during the provider request",async()=>{
    const f=setup();f.grant(1);f.grant(2);f.enable();f.coordinator.prepare(f.request);
    f.confirm.mockImplementationOnce(async(_id,_now,verify)=>{verify?.();f.coordinator.cancel();return f.response;});
    await expect(f.coordinator.confirm(approvalId)).rejects.toThrow("no result returned");
    f.coordinator.prepare(f.request);
    f.confirm.mockImplementationOnce(async(_id,_now,verify)=>{
      verify?.();f.replace(contextSnapshots([task,{...canvas,title:"Changed"}],scope,[mail],mail.account));return f.response;
    });
    await expect(f.coordinator.confirm(approvalId)).rejects.toThrow("no result returned");
  });
  it("rejects invented citations and consumes approval only once",async()=>{
    const f=setup();f.grant(1);f.grant(2);f.enable();f.coordinator.prepare(f.request);
    f.confirm.mockResolvedValueOnce({...f.response,text:JSON.stringify({status:"answered",answer:"Fake",citations:["E6"]})});
    await expect(f.coordinator.confirm(approvalId)).rejects.toThrow("citation validation failed");
    await expect(f.coordinator.confirm(approvalId)).rejects.toThrow("expired");
  });
});
