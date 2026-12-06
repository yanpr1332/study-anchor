import {expect,it,vi} from "vitest";
import {prepareCollection} from "./team-knowledge-collection-preview";
const workspace="20000000-0000-4000-8000-000000000101",user="10000000-0000-4000-8000-000000000101";
const doc="30000000-0000-4000-8000-000000000101",node="30000000-0000-4000-8000-000000000102";
const choice={title:"Reading group",audience:"member",
  sources:[{sourceKind:"document",sourceId:doc},{sourceKind:"node",sourceId:node}]};
it("hydrates only selected sources and publishes a bounded, ordered, metadata-free projection",()=>{
  const document=vi.fn(()=>({title:"Doc",text:"🌿".repeat(2600),sourcePath:"D:/private.pdf"}));
  const graph=vi.fn(()=>({title:"Node",note:"Note",evidence:"Evidence",documentId:doc,mergedSources:[]}));
  const v=prepareCollection(choice,workspace,user,{document,node:graph});
  expect(v.entries).toEqual([
    {sourceKind:"document",title:"Doc",excerpt:"🌿".repeat(2500)},
    {sourceKind:"node",title:"Node",excerpt:"Note\n\nEvidence"},
  ]);
  expect(v.truncated).toEqual([true,false]);
  expect(document).toHaveBeenCalledExactlyOnceWith(doc);
  expect(graph).toHaveBeenCalledExactlyOnceWith(node);
});
it("rejects duplicate and path-shaped selections before opening local data",()=>{
  const document=vi.fn(),graph=vi.fn(),local={document,node:graph};
  expect(()=>prepareCollection({...choice,sources:[choice.sources[0],choice.sources[0]]},workspace,user,local)).toThrow();
  expect(()=>prepareCollection({...choice,sources:[choice.sources[0],{...choice.sources[1],path:"D:/private"}]},
    workspace,user,local)).toThrow();
  expect(document).not.toHaveBeenCalled();
  expect(graph).not.toHaveBeenCalled();
});
it("binds the digest to audience, sequence, target workspace, actor and actual text",()=>{
  let text="One";
  const local={document:()=>({title:"Doc",text}),node:()=>({title:"Node",note:"N",evidence:"E"})};
  const digest=prepareCollection(choice,workspace,user,local).digest;
  expect(prepareCollection({...choice,audience:"all"},workspace,user,local).digest).not.toBe(digest);
  expect(prepareCollection({...choice,sources:[...choice.sources].reverse()},workspace,user,local).digest).not.toBe(digest);
  expect(prepareCollection(choice,user,workspace,local).digest).not.toBe(digest);
  text="Edited";
  expect(prepareCollection(choice,workspace,user,local).digest).not.toBe(digest);
});
