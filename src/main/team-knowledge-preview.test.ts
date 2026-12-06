import {expect,it,vi} from "vitest";
import {prepareTeamKnowledgePreview} from "./team-knowledge-preview";
const account="10000000-0000-4000-8000-000000000001",workspace="20000000-0000-4000-8000-000000000001";
const id="30000000-0000-4000-8000-000000000001";
const select={sourceId:id,sourceKind:"document",audience:"all"};
it("shares only the selected document's displayed text, excluding other metadata",()=>{
  const document=vi.fn(()=>({title:" Note ",text:"<img src=x>\u0000",sourcePath:"D:/private.pdf",sourceUrl:"https://hidden"}));
  const node=vi.fn();
  const actual=prepareTeamKnowledgePreview(select,workspace,account,{document,node});
  expect(actual).toEqual({sourceKind:"document",audience:"all",title:"Note",excerpt:"<img src=x>",
    truncated:false,digest:expect.stringMatching(/^[a-f0-9]{64}$/)});
  expect(document).toHaveBeenCalledExactlyOnceWith(id);
  expect(node).not.toHaveBeenCalled();
  expect(()=>prepareTeamKnowledgePreview({...select,title:"injected"},workspace,account,{document,node})).toThrow();
});
it("binds confirmation to output, account, role, workspace and original selection",()=>{
  let text="first";
  const sources={document:()=>({title:"Doc",text}),node:()=>({title:"Node",note:"private note",evidence:"evidence"})};
  const get=(input=select,ws=workspace,user=account)=>prepareTeamKnowledgePreview(input,ws,user,sources);
  const one=get().digest;
  expect(get({...select,audience:"member"}).digest).not.toBe(one);
  expect(get(select,workspace,workspace).digest).not.toBe(one);
  expect(get(select,account).digest).not.toBe(one);
  expect(get({...select,sourceId:account}).digest).not.toBe(one);
  text="second";expect(get().digest).not.toBe(one);
  expect(get({...select,sourceKind:"node"})).toMatchObject({excerpt:"private note\n\nevidence",sourceKind:"node"});
  text="🧪".repeat(8001);
  expect(get()).toMatchObject({excerpt:"🧪".repeat(8000),truncated:true});
});
