import {afterEach,expect,it} from "vitest";
import {KnowledgeStore} from "./knowledge-store";
import {GRAPH_LINK_CHANGED} from "../shared/knowledge-graph-model";

const stores:KnowledgeStore[]=[];
afterEach(()=>{while(stores.length)stores.pop()!.close();});
function fixture(){
  const store=new KnowledgeStore(":memory:");stores.push(store);
  function add(file:string,title:string,text:string){
    const input={sourcePath:`/fixtures/${file}.txt`,title:file,format:"text" as const,text};
    const doc=store.importText(input).document;
    const node=store.createGraphNode({documentId:doc.id,sourceOrdinal:0,expectedRevision:1,title,note:""});
    return {input,doc,node};
  }
  return {store,add};
}

it("compares only local graph nodes across documents and includes exact source excerpts",()=>{
  const {store,add}=fixture();
  const a=add("Alpha","Ｇｒｅｅｎ pigment","This molecule is a green pigment in one example.");
  const b=add("Beta","green pigment","A second green pigment is prominent in this chapter.");
  const c=add("Gamma","Different title","The third example uses a green pigment too.");
  add("False partial","Unrelated","Green pigmentation, in contrast, is not identical.");
  const sameDoc=store.createGraphNode({documentId:a.doc.id,sourceOrdinal:0,expectedRevision:1,title:"Another node",note:""});
  store.importText({sourcePath:"/fixtures/not-in-graph.txt",title:"Not in graph",format:"text",text:"Green pigment topic."});
  const hits=store.previewGraphLinks(a.node.id);
  expect(hits.map(x=>x.target.id)).toEqual([b.node.id,c.node.id]);
  expect(hits[0]).toMatchObject({basis:"same-title",match:"green pigment",
    source:{id:a.node.id,documentTitle:"Alpha",sourceOrdinal:0,sourceRevision:1,evidence:a.node.evidence},
    target:{id:b.node.id,documentTitle:"Beta",evidence:b.node.evidence}});
  expect(hits[1]).toMatchObject({basis:"shared-phrase",match:"green pigment"});
  expect(hits.some(x=>x.target.id===sameDoc.id)).toBe(false);
  expect(store.graph().edges).toEqual([]);
});

it("matches a Chinese concept in both source excerpts but excludes ordinary headings",()=>{
  const {store,add}=fixture();
  const a=add("A","叶绿素","这里描述叶绿素参与的过程。");
  const b=add("B","光吸收","叶绿素也存在于这段记录中。");
  const c=add("C","总结","本段标题常见，内容不同。");
  add("D","总结","另一个不应作为概念关联的通用标题。");
  expect(store.previewGraphLinks(a.node.id).map(x=>[x.target.id,x.match])).toEqual([[b.node.id,"叶绿素"]]);
  expect(store.previewGraphLinks(c.node.id)).toEqual([]);
});

it("writes only the selected, explicitly confirmed edge after revalidation; never creates a reverse duplicate",()=>{
  const {store,add}=fixture();
  const a=add("A","Green pigment","Green pigment is discussed here.");
  const b=add("B","Green pigment","Green pigment is discussed in this second distinct passage.");
  const first=store.previewGraphLinks(a.node.id)[0];
  const draft={sourceId:a.node.id,targetId:b.node.id,fingerprint:first.fingerprint,relation:"contrasts",note:"Reviewed"};
  expect(()=>store.confirmGraphLink({...draft,fingerprint:"0".repeat(64)})).toThrow(GRAPH_LINK_CHANGED);
  expect(()=>store.confirmGraphLink({...draft,documentId:a.doc.id})).toThrow();
  const edge=store.confirmGraphLink(draft);
  expect(edge).toMatchObject({relation:"contrasts",status:"confirmed",note:"Reviewed"});
  expect(store.graph().edges).toEqual([edge]);
  expect(store.previewGraphLinks(b.node.id)).toEqual([]);
  expect(()=>store.confirmGraphLink(draft)).toThrow(GRAPH_LINK_CHANGED);
});

it("refuses a suggestion after either source or a competing relation has changed",()=>{
  const {store,add}=fixture();
  const a=add("A","Green pigment","Green pigment is discussed first.");
  const b=add("B","Green pigment","Green pigment is discussed elsewhere.");
  const draft={sourceId:a.node.id,targetId:b.node.id,fingerprint:store.previewGraphLinks(a.node.id)[0].fingerprint,
    relation:"related",note:""};
  const existing=store.createGraphEdge({sourceId:b.node.id,targetId:a.node.id,relation:"supports",note:"prior"});
  expect(()=>store.confirmGraphLink(draft)).toThrow(GRAPH_LINK_CHANGED);
  expect(store.graph().edges).toEqual([existing]);
  store.deleteGraphEdge(existing.id);
  store.importText({...b.input,text:"A revised passage no longer matching."});
  expect(store.previewGraphLinks(a.node.id)).toEqual([]);
  expect(()=>store.confirmGraphLink(draft)).toThrow(GRAPH_LINK_CHANGED);
  expect(store.graph().edges).toEqual([]);
});
