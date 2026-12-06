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
import {AIGraphEdges} from "./ai-graph-edges";
import {GRAPH_EDGE_AI_ERRORS} from "../../shared/knowledge-ai-graph-edge";
import {KNOWLEDGE_DB_SCHEMA_VERSION} from "../../shared/knowledge-model";
import type {AIAnswer,AIPrivateSettings} from "../../shared/ai-model";

const sourceQuote="热胀冷缩描述物体体积和温度的关系。";
const targetQuote="金属受热时通常膨胀。";
const model={relation:"supports",note:"两段讲到热膨胀。",sourceQuote,targetQuote};
const stamp=new Date("2026-12-06T02:00:00Z");
const clean:Array<()=>void>=[];
afterEach(()=>{while(clean.length)clean.pop()!();});
function make(s:KnowledgeStore,name:string,text:string,title:string){
  const input={sourcePath:"/private/"+name+".txt",title:"PRIVATE-DOCUMENT-"+name,format:"text" as const,text};
  const doc=s.importText(input).document;
  const node=s.createGraphNode({documentId:doc.id,sourceOrdinal:0,expectedRevision:doc.revision,title,note:"DO-NOT-SEND-MY-NOTE"});
  return {doc,node,input};
}
async function fixture(){
  const dir=mkdtempSync(join(tmpdir(),"sa-ai-graph-edge-"));
  clean.push(()=>rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:50}));
  const s=new KnowledgeStore(":memory:"),ledger=new AIUsageLedger(join(dir,"usage.sqlite"));
  clean.push(()=>{s.close();ledger.close();});
  const a=make(s,"A",sourceQuote,"热胀冷缩"),b=make(s,"B",targetQuote,"金属膨胀");
  const other=make(s,"Other","DO-NOT-SEND-OTHER-EVIDENCE","No access requested");
  const reply=(value:unknown):AIAnswer=>({text:JSON.stringify(value),model:"stub",createdAt:stamp.toISOString(),
    usage:{inputTokens:25,outputTokens:25}});
  const ask=vi.fn(async(_config:AIPrivateSettings,_prompt:string)=>reply(model));
  const vault=new AIKeyVault(join(dir,"key.enc"),{isAsyncEncryptionAvailable:async()=>false,
    encryptStringAsync:async()=>Buffer.alloc(0),decryptStringAsync:async()=>({result:"",shouldReEncrypt:false})});
  const ai=new AIService(vault,ledger,{ask},()=>"sk-"+"x".repeat(40),()=>({}));
  await ai.initialize();
  const edge=new AIGraphEdges(ai,s,()=>stamp),pair={sourceId:a.node.id,targetId:b.node.id};
  const save=(id:string)=>({id,relation:"contrasts",note:"人工核对后的说明",confirmation:"REVIEWED_BOTH_GRAPH_SOURCES"});
  return {s,a,b,other,reply,ask,ai,edge,pair,save};
}
it("discloses exactly the reviewed two-input prompt once, then separately saves the human-approved relation",async()=>{
  const f=await fixture(),p=f.edge.prepare(f.pair);
  expect(p.prompt).toContain(sourceQuote);
  expect(p.prompt).toContain(targetQuote);
  for(const forbidden of [f.a.doc.id,f.b.node.id,"/private","PRIVATE-DOCUMENT","DO-NOT-SEND"])
    expect(p.prompt).not.toContain(forbidden);
  await expect(f.ai.confirm(p.approvalId,stamp)).rejects.toThrow("scope mismatch");
  expect(f.ask).not.toHaveBeenCalled();
  expect(()=>f.edge.save(f.save(p.approvalId))).toThrow(GRAPH_EDGE_AI_ERRORS.expired);
  const d=await f.edge.confirm(p.approvalId);
  expect(d).toMatchObject(model);
  expect(f.ask.mock.calls[0][1]).toBe(p.prompt);
  expect(f.s.graph().edges).toEqual([]);
  expect(()=>f.edge.save({...f.save(d.id),sourceQuote:"fake"})).toThrow();
  const saved=f.edge.save(f.save(d.id));
  expect(saved).toMatchObject({...f.pair,relation:"contrasts",status:"confirmed",note:"人工核对后的说明",aiCitations:[
    {side:"source",documentId:f.a.doc.id,quote:sourceQuote,sourceRevision:1,needsReview:false},
    {side:"target",documentId:f.b.doc.id,quote:targetQuote,sourceRevision:1,needsReview:false},
  ]});
  expect(f.edge.prepare.bind(f.edge,{sourceId:f.b.node.id,targetId:f.a.node.id})).toThrow(GRAPH_EDGE_AI_ERRORS.changed);
  expect(()=>f.edge.save(f.save(d.id))).toThrow(GRAPH_EDGE_AI_ERRORS.expired);
  expect(f.ask).toHaveBeenCalledTimes(1);
});
it("rejects swapped or forged evidence and does not persist drafts or cancelled previews",async()=>{
  const f=await fixture();
  for(const bad of [{...model,sourceQuote:targetQuote,targetQuote:sourceQuote},{...model,targetQuote:"虚构的材料"}]){
    f.ask.mockResolvedValueOnce(f.reply(bad));
    await expect(f.edge.confirm(f.edge.prepare(f.pair).approvalId)).rejects.toThrow(GRAPH_EDGE_AI_ERRORS.invalid);
  }
  const id=f.edge.prepare(f.pair).approvalId;f.edge.cancel(id);
  await expect(f.edge.confirm(id)).rejects.toThrow(GRAPH_EDGE_AI_ERRORS.expired);
  expect(f.s.graph().edges).toEqual([]);
  expect(f.ask).toHaveBeenCalledTimes(2);
});
it("rechecks both nodes and intervening links before transmission and local write",async()=>{
  const f=await fixture(),p=f.edge.prepare(f.pair);
  f.s.editGraphNode({id:f.a.node.id,title:"改名后的节点",note:""});
  await expect(f.edge.confirm(p.approvalId)).rejects.toThrow(GRAPH_EDGE_AI_ERRORS.changed);
  expect(f.ask).not.toHaveBeenCalled();
  const d=await f.edge.confirm(f.edge.prepare(f.pair).approvalId);
  const competing=f.s.createGraphEdge({...f.pair,relation:"related",note:"Manual"});
  expect(()=>f.edge.save(f.save(d.id))).toThrow(GRAPH_EDGE_AI_ERRORS.changed);
  expect(f.s.graph().edges).toEqual([competing]);
  expect(competing.aiCitations).toBeUndefined();
});
it("keeps original quotes after node merge, marks updates stale, and removes a deleted source quote without relabeling",async()=>{
  const f=await fixture(),d=await f.edge.confirm(f.edge.prepare(f.pair).approvalId),saved=f.edge.save(f.save(d.id));
  const merge={keepId:f.other.node.id,mergeId:f.a.node.id};
  f.s.confirmGraphMerge({...merge,fingerprint:f.s.previewGraphMerge(merge).fingerprint});
  expect(f.s.graph().edges[0]).toMatchObject({id:saved.id,sourceId:f.other.node.id,
    aiCitations:[{documentId:f.a.doc.id,quote:sourceQuote},{documentId:f.b.doc.id,quote:targetQuote}]});
  f.s.importText({...f.a.input,text:"Revised source"});
  expect(f.s.graph().edges[0].aiCitations?.[0]).toMatchObject({needsReview:true,quote:sourceQuote});
  f.s.deleteDocument(f.a.doc.id);
  expect(f.s.graph().edges[0].aiCitations).toMatchObject([{documentId:f.b.doc.id,quote:targetQuote}]);
});
it("backs up v10 then preserves manually authored links through migration",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"sa-graph-edge-v10-"));
  clean.push(()=>rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:50}));
  const name="study-anchor-knowledge.sqlite",path=join(dir,name),oldStore=new KnowledgeStore(path);
  const a=make(oldStore,"a",sourceQuote,"热胀冷缩"),b=make(oldStore,"b",targetQuote,"金属膨胀");
  const saved=oldStore.createGraphEdge({sourceId:a.node.id,targetId:b.node.id,relation:"related",note:"manual"});
  oldStore.close();
  const old=new DatabaseSync(path);old.exec("DROP TABLE knowledge_graph_ai_edge_sources; DROP TABLE knowledge_graph_ai_edges; PRAGMA user_version=10");old.close();
  expect(await backupBeforeMigration(dir,name,KNOWLEDGE_DB_SCHEMA_VERSION)).toBeTruthy();
  const upgraded=new KnowledgeStore(path);clean.push(()=>upgraded.close());
  expect(upgraded.graph().edges).toEqual([saved]);
});
