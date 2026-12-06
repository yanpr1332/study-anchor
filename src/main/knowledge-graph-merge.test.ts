import {afterEach,expect,it} from "vitest";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {KnowledgeStore} from "./knowledge-store";
import {backupBeforeMigration} from "./local-backup";
import {KNOWLEDGE_DB_SCHEMA_VERSION} from "../shared/knowledge-model";
import {GRAPH_MERGE_CHANGED,GRAPH_MERGE_CONFLICT,GRAPH_MERGE_STALE} from "../shared/knowledge-graph-model";

const clean:Array<()=>void>=[];
afterEach(()=>{while(clean.length)clean.pop()!();});
function fixture(path=":memory:"){
  const s=new KnowledgeStore(path);clean.push(()=>s.close());
  const add=(name:string)=>{
    const input={title:name,sourcePath:`/fixtures/${name}.txt`,format:"text" as const,text:name+" source sentence."};
    const doc=s.importText(input).document;
    const node=s.createGraphNode({documentId:doc.id,sourceOrdinal:0,expectedRevision:1,title:name,note:name+" note"});
    return {input,doc,node};
  };
  const keep=add("Alpha"),merge=add("Beta"),other=add("Gamma");
  const request={keepId:keep.node.id,mergeId:merge.node.id};
  return {s,keep,merge,other,request};
}
it("previews without writing, then preserves citations and rewires both directions in one transaction",()=>{
  const dir=mkdtempSync(join(tmpdir(),"sa-graph-merge-"));
  clean.push(()=>rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:50}));
  const path=join(dir,"knowledge.sqlite");
  const {s,keep,merge,other,request}=fixture(path);
  const input={sourceId:merge.node.id,targetId:other.node.id,relation:"related",note:"Beta to Gamma"};
  const e=s.createGraphEdge(input);
  const e2=s.createGraphEdge({sourceId:other.node.id,targetId:merge.node.id,relation:"supports",note:"Gamma to Beta"});
  const card=s.createCard({documentId:merge.doc.id,sourceOrdinal:0,question:"Q",answer:"A"});
  const before=s.graph(),plan=s.previewGraphMerge(request);
  expect(s.graph()).toEqual(before);
  expect(plan.keep.id).toBe(keep.node.id);
  expect(plan.absorbed.evidence).toBe(merge.node.evidence);
  expect(plan.moves.map(x=>x.after)).toEqual(expect.arrayContaining([
    {...e,sourceId:keep.node.id},{...e2,targetId:keep.node.id}]));
  const result=s.confirmGraphMerge({...request,fingerprint:plan.fingerprint});
  expect(result).toMatchObject({id:keep.node.id,evidence:keep.node.evidence,mergedSources:[{
    id:merge.node.id,documentId:merge.doc.id,evidence:merge.node.evidence,sourceRevision:1,note:"Beta note",needsReview:false,
  }]});
  expect(s.graph().nodes.map(n=>n.id).sort()).toEqual([keep.node.id,other.node.id].sort());
  expect(s.graph().edges).toEqual(expect.arrayContaining(plan.moves.map(x=>x.after)));
  expect(s.listCards()).toEqual([card]);
  expect(s.listDocuments()).toHaveLength(3);
  clean.pop()!();
  const reopen=new KnowledgeStore(path);clean.push(()=>reopen.close());
  expect(reopen.graph().nodes).toContainEqual(result);
  expect(reopen.graph().edges).toHaveLength(2);
});
it("rejects stale previews and never converts a relationship to a self edge or collapses duplicates",()=>{
  const {s,keep,merge,other,request}=fixture();
  const relation={sourceId:merge.node.id,targetId:other.node.id,relation:"related",note:"original"};
  const plan=s.previewGraphMerge(request);
  const first=s.createGraphEdge(relation);
  expect(()=>s.confirmGraphMerge({...request,fingerprint:plan.fingerprint})).toThrow(GRAPH_MERGE_CHANGED);
  const second=s.createGraphEdge({...relation,sourceId:keep.node.id,note:"independent"});
  const before=s.graph();
  expect(()=>s.previewGraphMerge(request)).toThrow(GRAPH_MERGE_CONFLICT);
  expect(s.graph()).toEqual(before);
  s.deleteGraphEdge(second.id);
  s.createGraphEdge({...relation,sourceId:keep.node.id,targetId:merge.node.id});
  expect(()=>s.previewGraphMerge(request)).toThrow(GRAPH_MERGE_CONFLICT);
  expect(s.graph().edges).toContainEqual(first);
});
it("retains transitive evidence, then marks only changed citations stale and removes deleted citations",()=>{
  const {s,keep,merge,other,request}=fixture();
  const inner=s.previewGraphMerge({keepId:merge.node.id,mergeId:other.node.id});
  s.confirmGraphMerge({keepId:merge.node.id,mergeId:other.node.id,fingerprint:inner.fingerprint});
  const plan=s.previewGraphMerge(request);
  const saved=s.confirmGraphMerge({...request,fingerprint:plan.fingerprint});
  expect(saved.mergedSources?.map(n=>n.id).sort()).toEqual([merge.node.id,other.node.id].sort());
  s.importText({...other.input,text:"New Gamma passage."});
  expect(s.graph().nodes[0]).toMatchObject({needsReview:false,mergedSources:expect.arrayContaining([
    expect.objectContaining({id:other.node.id,needsReview:true,evidence:other.node.evidence}),
    expect.objectContaining({id:merge.node.id,needsReview:false}),
  ])});
  s.deleteDocument(other.doc.id);
  expect(s.graph().nodes[0].mergedSources).toHaveLength(1);
  expect(s.deleteGraphNode(keep.node.id)).toBe(true);
  expect(s.listDocuments()).toHaveLength(2);
});
it("rejects raw missing confirmation, same-node merge and source updates between preview and save",()=>{
  const {s,keep,merge,request}=fixture();
  expect(()=>s.previewGraphMerge({...request,mergeId:keep.node.id})).toThrow("不同");
  expect(()=>s.confirmGraphMerge(request)).toThrow();
  const {fingerprint}=s.previewGraphMerge(request);
  s.importText({...merge.input,text:"Rewritten Beta passage."});
  expect(()=>s.confirmGraphMerge({...request,fingerprint})).toThrow(GRAPH_MERGE_STALE);
  expect(s.graph().nodes).toHaveLength(3);
});
it("upgrades v8 with a backup without changing existing graph nodes",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"sa-graph-v8-"));
  clean.push(()=>rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:50}));
  const name="study-anchor-knowledge.sqlite",path=join(dir,name);
  const {s}=fixture(path);const before=s.graph();clean.pop()!();
  const old=new DatabaseSync(path);
  old.exec("DROP TABLE knowledge_graph_ai_edge_sources; DROP TABLE knowledge_graph_ai_edges; DROP TABLE knowledge_graph_ai_origins; DROP TABLE knowledge_graph_merged_sources; PRAGMA user_version=8");old.close();
  const backup=await backupBeforeMigration(dir,name,KNOWLEDGE_DB_SCHEMA_VERSION);
  expect(backup).toBeTruthy();
  const backupDb=new DatabaseSync(join(backup!,name),{readOnly:true});
  expect(backupDb.prepare("PRAGMA user_version").get()).toMatchObject({user_version:8});
  backupDb.close();
  const upgraded=new KnowledgeStore(path);clean.push(()=>upgraded.close());
  expect(upgraded.graph()).toEqual(before);
});
