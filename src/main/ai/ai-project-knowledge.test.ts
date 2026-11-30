import {afterEach,describe,expect,it,vi} from "vitest";
import {AIProjectKnowledgeCoordinator} from "./ai-project-knowledge";
import {AIProjectStore} from "./ai-project-store";
import {KnowledgeStore} from "../knowledge-store";
import type {AIApprovalScope} from "./ai-service";
const now=new Date("2026-11-30T00:00:00.000Z");
const approvalId="a42e9abc-42e9-4a2e-8b7c-a42e9a42e9a4";
const stores:Array<AIProjectStore|KnowledgeStore>=[];
function setup(){
  const projects=new AIProjectStore(":memory:");stores.push(projects);
  const knowledge=new KnowledgeStore(":memory:");stores.push(knowledge);
  const project=projects.createProject({name:"Coursework",purpose:"Study from selected notes"},now);
  const first=knowledge.importText({
    sourcePath:"/private/student-notes/pomodoro.md",title:"Pomodoro lecture notes",
    format:"markdown",
    text:"Pomodoro study method: work for 25 minutes, then take a 5-minute break. Repeat four sessions before a longer break. Use a written task list to decide the next study action.",
  },now).document;
  const second=knowledge.importText({
    sourcePath:"/private/student-notes/spaced-repetition.md",title:"Spaced repetition notes",
    format:"markdown",
    text:"Spaced repetition schedules reviews at increasing intervals. Retrieve the answer from memory before checking the notes. Adjust the next interval after each recall attempt.",
  },now).document;
  const grant=(documentId:string,remote=true)=>{
    projects.setSourceGrant({projectId:project.id,sourceType:"knowledge-document",
      sourceId:documentId,canReadLocal:true,canSendRemote:remote,expiresAt:null},now);
  };
  const enable=()=>{
    projects.setActionGrant({projectId:project.id,action:"knowledge.answer",
      enabled:true,expiresAt:null},now);
  };
  const answer={text:JSON.stringify({status:"answered",answer:"Use 25-minute focus blocks followed by 5-minute breaks.",citations:["E1"]}),
    model:"gpt-4.1-mini",usage:{inputTokens:220,outputTokens:60},createdAt:now.toISOString()};
  const prepare=vi.fn((prompt:string,_at?:Date,_scope?:AIApprovalScope)=>({
    approvalId,prompt,model:"gpt-4.1-mini",provider:"openai" as const,endpointLabel:"openai",
    expiresAt:"2026-11-30T00:02:00.000Z",maxOutputTokens:512,
  }));
  const confirm=vi.fn(async(_id:string,_at?:Date,authorize?:()=>void,_scope?:AIApprovalScope)=>{
    authorize?.();return answer;
  });
  const search=vi.fn(async(query:string,documentIds:readonly string[])=>
    knowledge.search(query,documentIds));
  const coordinator=new AIProjectKnowledgeCoordinator(
    {prepare,confirm},projects,knowledge,search,()=>now,
  );
  return {projects,knowledge,project,first,second,grant,enable,prepare,confirm,coordinator,search};
}
afterEach(()=>{while(stores.length)stores.pop()!.close();});

describe("AI project knowledge retrieval with source-scoped consent and verified citations",()=>{
  it("previews only selected authorized passages and returns citations bound to the local source",async()=>{
    const f=setup();f.grant(f.first.id);f.grant(f.second.id);f.enable();
    const preview=await f.coordinator.prepare({
      projectId:f.project.id,documentIds:[f.first.id],question:"What is the Pomodoro study method?",
    });
    expect(preview.prompt).toContain("Pomodoro study method");
    expect(preview.prompt).toContain("Pomodoro lecture notes");
    expect(preview.prompt).not.toContain("Spaced repetition notes");
    expect(preview.prompt).not.toContain("/private/student-notes");
    expect(f.prepare).toHaveBeenCalledWith(expect.any(String),now,"project-knowledge");
    expect(f.confirm).not.toHaveBeenCalled();
    const result=await f.coordinator.confirm(approvalId);
    expect(f.confirm).toHaveBeenCalledWith(approvalId,now,expect.any(Function),"project-knowledge");
    expect(result).toMatchObject({
      status:"answered",answer:"Use 25-minute focus blocks followed by 5-minute breaks.",
      citations:[{evidenceId:"E1",documentId:f.first.id,documentTitle:"Pomodoro lecture notes",documentRevision:1}],
    });
    expect(result.citations[0].excerpt).toContain("25 minutes");
  });

  it("retrieves scoped Chinese evidence from a natural-language question without a neural model",async()=>{
    const f=setup();
    const document=f.knowledge.importText({
      sourcePath:"/private/student-notes/chinese-spacing.md",title:"间隔重复学习笔记",
      format:"markdown",text:"间隔重复学习应安排在逐渐增加的时间间隔中，并在查看笔记前先尝试回忆。",
    },now).document;
    f.grant(document.id);f.enable();
    const preview=await f.coordinator.prepare({
      projectId:f.project.id,documentIds:[document.id],question:"请解释间隔重复学习的方法？",
    });
    expect(preview.prompt).toContain("间隔重复学习");
    expect(preview.prompt).not.toContain("/private/student-notes");
    expect(f.prepare).toHaveBeenCalledTimes(1);
  });

  it("requires local read, remote-send consent and the separate knowledge answer action",async()=>{
    const f=setup();f.grant(f.first.id,false);f.enable();
    await expect(f.coordinator.prepare({
      projectId:f.project.id,documentIds:[f.first.id],question:"Pomodoro",
    })).rejects.toThrow("configured model endpoint transmission");
    expect(f.prepare).not.toHaveBeenCalled();
    f.grant(f.first.id,true);
    f.projects.setActionGrant({projectId:f.project.id,action:"knowledge.answer",
      enabled:false,expiresAt:null},now);
    await expect(f.coordinator.prepare({
      projectId:f.project.id,documentIds:[f.first.id],question:"Pomodoro",
    })).rejects.toThrow("knowledge.answer");
    expect(f.prepare).not.toHaveBeenCalled();
  });

  it("rejects empty evidence and forged or deleted document IDs before preparing a provider request",async()=>{
    const f=setup();f.grant(f.first.id);f.enable();
    await expect(f.coordinator.prepare({
      projectId:f.project.id,documentIds:[f.first.id],question:"Quantum entanglement",
    })).rejects.toThrow("No relevant passage");
    await expect(f.coordinator.prepare({
      projectId:f.project.id,documentIds:["fc926d48-ac41-46a1-8a4c-e9308b32b309"],question:"Pomodoro",
    })).rejects.toThrow();
    expect(f.prepare).not.toHaveBeenCalled();
  });

  it("blocks a revoked source before provider confirmation",async()=>{
    const f=setup();f.grant(f.first.id);f.enable();
    await f.coordinator.prepare({projectId:f.project.id,documentIds:[f.first.id],question:"Pomodoro"});
    f.projects.revokeSourceGrant({projectId:f.project.id,sourceType:"knowledge-document",sourceId:f.first.id},now);
    await expect(f.coordinator.confirm(approvalId)).rejects.toThrow("local reading");
    expect(f.confirm).not.toHaveBeenCalled();
  });

  it("rechecks source permission after the provider responds and suppresses a now-unauthorized answer",async()=>{
    const f=setup();f.grant(f.first.id);f.enable();
    await f.coordinator.prepare({projectId:f.project.id,documentIds:[f.first.id],question:"Pomodoro"});
    f.confirm.mockImplementationOnce(async(_id,_at,authorize)=>{
      authorize?.();
      f.projects.revokeSourceGrant({projectId:f.project.id,sourceType:"knowledge-document",sourceId:f.first.id},now);
      return {text:JSON.stringify({status:"answered",answer:"A hidden answer.",citations:["E1"]}),
        model:"gpt-4.1-mini",usage:{inputTokens:10,outputTokens:10},createdAt:now.toISOString()};
    });
    await expect(f.coordinator.confirm(approvalId)).rejects.toThrow("already sent to the selected provider");
  });

  it("invalidates a preview if a selected document revision changes",async()=>{
    const f=setup();f.grant(f.first.id);f.enable();
    await f.coordinator.prepare({projectId:f.project.id,documentIds:[f.first.id],question:"Pomodoro"});
    f.knowledge.importText({
      sourcePath:"/private/student-notes/pomodoro.md",title:"Pomodoro lecture notes",
      format:"markdown",text:"Updated notes: Pomodoro sessions now use 30 minutes of focus and 7 minutes of rest.",
    },new Date(now.getTime()+1000));
    await expect(f.coordinator.confirm(approvalId)).rejects.toThrow("source changed");
    expect(f.confirm).not.toHaveBeenCalled();
  });

  it("rejects provider citations that point outside the previewed evidence set",async()=>{
    const f=setup();f.grant(f.first.id);f.enable();
    await f.coordinator.prepare({projectId:f.project.id,documentIds:[f.first.id],question:"Pomodoro"});
    f.confirm.mockResolvedValueOnce({
      text:JSON.stringify({status:"answered",answer:"Unsupported answer.",citations:["E6"]}),
      model:"gpt-4.1-mini",usage:{inputTokens:10,outputTokens:10},createdAt:now.toISOString(),
    });
    await expect(f.coordinator.confirm(approvalId)).rejects.toThrow("citations failed validation");
  });

  it("requires explicit insufficient-evidence status instead of an uncited answer",async()=>{
    const f=setup();f.grant(f.first.id);f.enable();
    await f.coordinator.prepare({projectId:f.project.id,documentIds:[f.first.id],question:"Pomodoro"});
    f.confirm.mockResolvedValueOnce({
      text:JSON.stringify({status:"answered",answer:"No citation.",citations:[]}),
      model:"gpt-4.1-mini",usage:{inputTokens:10,outputTokens:10},createdAt:now.toISOString(),
    });
    await expect(f.coordinator.confirm(approvalId)).rejects.toThrow("citations failed validation");
  });

  it("does not resurrect a preview when cancellation occurs during local retrieval",async()=>{
    const f=setup();f.grant(f.first.id);f.enable();
    let release!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve;});
    f.search.mockImplementationOnce(async(query,ids)=>{
      await gate;return f.knowledge.search(query,ids);
    });
    const request=f.coordinator.prepare({projectId:f.project.id,documentIds:[f.first.id],question:"Pomodoro"});
    f.coordinator.cancel();
    release();
    await expect(request).rejects.toThrow("canceled or replaced");
    expect(f.prepare).not.toHaveBeenCalled();
    await expect(f.coordinator.confirm(approvalId)).rejects.toThrow("expired or was replaced");
  });

  it("a late old retrieval cannot overwrite the newer project preview",async()=>{
    const f=setup();f.grant(f.first.id);f.grant(f.second.id);f.enable();
    let release!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve;});
    f.search.mockImplementationOnce(async(query,ids)=>{
      await gate;return f.knowledge.search(query,ids);
    });
    const old=f.coordinator.prepare({projectId:f.project.id,documentIds:[f.first.id],question:"Pomodoro"});
    const newer=await f.coordinator.prepare({projectId:f.project.id,documentIds:[f.second.id],question:"Spaced repetition"});
    expect(newer.prompt).toContain("Spaced repetition notes");
    release();
    await expect(old).rejects.toThrow("canceled or replaced");
    expect(f.prepare).toHaveBeenCalledTimes(1);
    const accepted=await f.coordinator.confirm(approvalId);
    expect(accepted.citations[0].documentId).toBe(f.second.id);
  });

  it("stops keyword fallback and passage reads when a source is revoked during retrieval",async()=>{
    const f=setup();f.grant(f.first.id);f.enable();
    const passage=vi.spyOn(f.knowledge,"getPassage");
    f.search.mockImplementationOnce(async()=>{
      f.projects.revokeSourceGrant({projectId:f.project.id,sourceType:"knowledge-document",sourceId:f.first.id},now);
      return [];
    });
    await expect(f.coordinator.prepare({projectId:f.project.id,documentIds:[f.first.id],question:"What is Pomodoro?"}))
      .rejects.toThrow("local reading");
    expect(f.search).toHaveBeenCalledTimes(1);
    expect(passage).not.toHaveBeenCalled();
    expect(f.prepare).not.toHaveBeenCalled();
  });

  it("accepts multiline questions without passing control characters to the lexical search",async()=>{
    const f=setup();f.grant(f.first.id);f.enable();
    const preview=await f.coordinator.prepare({projectId:f.project.id,documentIds:[f.first.id],question:"Pomodoro\nstudy method"});
    expect(f.search).toHaveBeenCalledWith("Pomodoro study method",[f.first.id]);
    expect(preview.prompt).toContain("Pomodoro lecture notes");
  });

  it("cancellation discards the pending project knowledge approval",async()=>{
    const f=setup();f.grant(f.first.id);f.enable();
    await f.coordinator.prepare({projectId:f.project.id,documentIds:[f.first.id],question:"Pomodoro"});
    f.coordinator.cancel();
    await expect(f.coordinator.confirm(approvalId)).rejects.toThrow("expired or was replaced");
    expect(f.confirm).not.toHaveBeenCalled();
  });
});
