import {describe,it,expect} from "vitest";
import {canRelinkKnowledgeSource,prepareKnowledgeRefresh} from "./knowledge-source-lifecycle-ui";

const ID="00000000-0000-4000-8000-000000000001";
describe("source review selection is explicit",()=>{
  it("includes only changed checked and hashed source records",()=>{
    const rows=[
      {documentId:ID,title:"Changed",revision:2,status:"changed" as const,
        observedHash:"a".repeat(64)},
      {documentId:"00000000-0000-4000-8000-000000000002",
        title:"Unchanged",revision:1,status:"unchanged" as const},
      {documentId:"00000000-0000-4000-8000-000000000003",
        title:"Unavailable",revision:1,status:"missing" as const},
    ];
    expect(prepareKnowledgeRefresh(rows,[ID,rows[1].documentId,rows[2].documentId]))
      .toEqual([{documentId:ID,expectedRevision:2,observedHash:"a".repeat(64)}]);
    expect(prepareKnowledgeRefresh(rows,[])).toEqual([]);
  });
});

it("offers relink for an identical backup copy while the current source is still present",()=>{
  const row={documentId:ID,title:"Original",revision:1};
  for(const status of ["unchanged","missing"] as const){
    expect(canRelinkKnowledgeSource({...row,status})).toBe(true);
    expect(canRelinkKnowledgeSource({...row,status,relinkUnsupported:true})).toBe(false);
  }
  for(const status of ["changed","stale","unreadable","web-excerpt","local-note"] as const)
    expect(canRelinkKnowledgeSource({...row,status})).toBe(false);
});
