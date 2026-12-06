import {afterEach,expect,it,vi} from "vitest";
import {mkdtempSync,rmSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {KnowledgeStore} from "../knowledge-store";
import {backupBeforeMigration} from "../local-backup";
import {AIService} from "./ai-service";
import {AIUsageLedger} from "./ai-usage";
import {AIKeyVault} from "./ai-vault";
import {AIGraphDrafts} from "./ai-graph-drafts";
import {GRAPH_AI_ERRORS} from "../../shared/knowledge-ai-graph";
import {KNOWLEDGE_DB_SCHEMA_VERSION} from "../../shared/knowledge-model";
import type {AIAnswer,AIPrivateSettings} from "../../shared/ai-model";

const quote="金星的自转方向与地球相反。";
const model={title:"金星自转",note:"按原文，金星自转方向与地球相反。",quote};
const stamp=new Date("2026-12-06T02:00:00Z");
const clean:Array<()=>void>=[];
afterEach(()=>{while(clean.length)clean.pop()!();});
async function fixture(){
  const dir=mkdtempSync(join(tmpdir(),"sa-ai-graph-"));
  clean.push(()=>rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:50}));
  const store=new KnowledgeStore(":memory:"),ledger=new AIUsageLedger(join(dir,"usage.sqlite"));
  clean.push(()=>{store.close();ledger.close();});
  const author={sourcePath:"/private/graph.txt",title:"LOCAL-DOC-TITLE",format:"text" as const};
  const read=(text:string)=>store.importText({...author,text}).document;
  const doc=read("背景".repeat(270)+" "+quote);
  store.importText({...author,sourcePath:"/private/other.txt",text:"OTHER-DOCUMENT-PRIVATE"});
  const reply=(value:unknown):AIAnswer=>({text:JSON.stringify(value),model:"stub",createdAt:stamp.toISOString(),
    usage:{inputTokens:25,outputTokens:25}});
  const ask=vi.fn(async(_config:AIPrivateSettings,_prompt:string)=>reply(model));
  const vault=new AIKeyVault(join(dir,"key.enc"),{isAsyncEncryptionAvailable:async()=>false,
    encryptStringAsync:async()=>Buffer.alloc(0),
    decryptStringAsync:async()=>({result:"",shouldReEncrypt:false})});
  const ai=new AIService(vault,ledger,{ask},()=>"sk-"+"x".repeat(40),()=>({}));
  await ai.initialize();
  const graph=new AIGraphDrafts(ai,store,()=>stamp);
  const request={documentId:doc.id,ordinal:0,revision:doc.revision};
  const save=(id:string)=>({id,title:"金星自转（已核对）",note:"人工复核笔记。",confirmation:"REVIEWED_GRAPH_EVIDENCE"});
  return {graph,ai,ask,ledger,store,request,save,read,reply};
}
it("does not call AI at preview or persist before review; exactly discloses the preview in its separate scope",async()=>{
  const f=await fixture(),preview=f.graph.prepare(f.request);
  expect(preview.prompt).toContain(quote);
  for(const secret of [f.request.documentId,"LOCAL-DOC-TITLE","OTHER-DOCUMENT-PRIVATE","/private"])
    expect(preview.prompt).not.toContain(secret);
  await expect(f.ai.confirm(preview.approvalId,stamp)).rejects.toThrow("scope mismatch");
  expect(f.ask).not.toHaveBeenCalled();
  expect(f.ledger.today(stamp).used).toBe(0);
  expect(()=>f.graph.save(f.save(preview.approvalId))).toThrow(GRAPH_AI_ERRORS.expired);
  const draft=await f.graph.confirm(preview.approvalId);
  expect(draft).toMatchObject(model);
  expect(f.ask.mock.calls[0][1]).toBe(preview.prompt);
  expect(f.store.graph()).toEqual({nodes:[],edges:[]});
  expect(()=>f.graph.save({...f.save(draft.id),quote:"fake"})).toThrow();
  expect(()=>f.graph.save({...f.save(draft.id),confirmation:""})).toThrow();
  const saved=f.graph.save(f.save(draft.id));
  expect(saved).toMatchObject({fromAI:true,evidence:quote,sourceOrdinal:0,sourceRevision:1,
    title:"金星自转（已核对）",note:"人工复核笔记。"});
  expect(f.store.editGraphNode({id:saved.id,title:"更正后的名称",note:""})).toMatchObject({fromAI:true,evidence:quote});
  expect(f.ask).toHaveBeenCalledTimes(1);
  expect(()=>f.graph.save(f.save(draft.id))).toThrow(GRAPH_AI_ERRORS.expired);
});
it("rejects changed source before an AI call and again before local save",async()=>{
  const f=await fixture(),p=f.graph.prepare(f.request);
  const current=f.read("修改后："+quote);
  await expect(f.graph.confirm(p.approvalId)).rejects.toThrow(GRAPH_AI_ERRORS.changed);
  expect(f.ask).not.toHaveBeenCalled();
  const valid=f.graph.prepare({...f.request,revision:current.revision});
  const draft=await f.graph.confirm(valid.approvalId);
  f.read("再次修改："+quote);
  expect(()=>f.graph.save(f.save(draft.id))).toThrow(GRAPH_AI_ERRORS.changed);
  expect(f.store.graph().nodes).toEqual([]);
});
it("rejects fabricated evidence and unexpected fields; cancels an unsubmitted preview",async()=>{
  const f=await fixture();
  for(const bad of [{...model,quote:"未在资料中出现。"},{...model,extra:"arbitrary"}]){
    f.ask.mockResolvedValueOnce(f.reply(bad));
    const p=f.graph.prepare(f.request);
    await expect(f.graph.confirm(p.approvalId)).rejects.toThrow(GRAPH_AI_ERRORS.invalid);
  }
  const pending=f.graph.prepare(f.request);
  f.graph.cancel(pending.approvalId);
  await expect(f.graph.confirm(pending.approvalId)).rejects.toThrow(GRAPH_AI_ERRORS.expired);
  expect(f.store.graph().nodes).toEqual([]);
  expect(f.ask).toHaveBeenCalledTimes(2);
});
it("retains AI provenance on archived citations without relabeling manually authored nodes",async()=>{
  const f=await fixture(),p=f.graph.prepare(f.request);
  const draft=await f.graph.confirm(p.approvalId);
  const manual=f.store.createGraphNode({documentId:f.request.documentId,sourceOrdinal:0,
    expectedRevision:f.request.revision,title:"手动节点",note:""});
  expect(()=>f.graph.save({...f.save(draft.id),title:manual.title})).toThrow("同名节点");
  const created=f.graph.save(f.save(draft.id));
  const ids={keepId:manual.id,mergeId:created.id};
  const preview=f.store.previewGraphMerge(ids);
  const merged=f.store.confirmGraphMerge({...ids,fingerprint:preview.fingerprint});
  expect(merged.fromAI).toBeUndefined();
  expect(merged.mergedSources).toMatchObject([{id:created.id,fromAI:true,evidence:quote}]);
});
it("backs up and upgrades a v9 profile without relabeling existing graph records",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"sa-graph-ai-v9-"));
  clean.push(()=>rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:50}));
  const name="study-anchor-knowledge.sqlite",path=join(dir,name);
  const prior=new KnowledgeStore(path);
  const doc=prior.importText({sourcePath:"/fixture/a.txt",title:"Old",text:quote,format:"text"}).document;
  const node=prior.createGraphNode({documentId:doc.id,sourceOrdinal:0,expectedRevision:doc.revision,title:"手工",note:""});
  prior.close();
  const old=new DatabaseSync(path);old.exec("DROP TABLE knowledge_graph_ai_edge_sources; DROP TABLE knowledge_graph_ai_edges; DROP TABLE knowledge_graph_ai_origins; PRAGMA user_version=9");old.close();
  expect(await backupBeforeMigration(dir,name,KNOWLEDGE_DB_SCHEMA_VERSION)).toBeTruthy();
  const upgraded=new KnowledgeStore(path);clean.push(()=>upgraded.close());
  expect(upgraded.graph()).toEqual({nodes:[node],edges:[]});
});
