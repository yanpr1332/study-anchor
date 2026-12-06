import {createHash} from "node:crypto";
import type {
  GraphLinkEvidence,GraphLinkSuggestion,GraphNode,KnowledgeGraphSnapshot,
} from "../shared/knowledge-graph-model";

const suggestionLimit=12;
const ordinaryTitles=new Set(["chapter","introduction","overview","summary","notes","reading","小结","引言","概述","总结","目录","学习笔记"]);
const normalize=(s:string)=>s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
const useful=(phrase:string)=>!ordinaryTitles.has(phrase)&&
  (/[\p{Script=Han}]/u.test(phrase)?phrase.replaceAll(" ","").length>=2:phrase.replaceAll(" ","").length>=4);
function hasPhrase(body:string,phrase:string):boolean{
  if(/^\p{Script=Han}{3,}$/u.test(phrase))return body.includes(phrase);
  return (" "+body+" ").includes(" "+phrase+" ");
}
function evidence(n:GraphNode):GraphLinkEvidence{
  const {id,documentId,documentTitle,title,evidence,sourceOrdinal,sourcePage,sourceHash,sourceRevision}=n;
  return {id,documentId,documentTitle,title,evidence,sourceOrdinal,sourcePage,sourceHash,sourceRevision};
}

/** Explicit preview over existing local graph nodes only. Never scans the filesystem or makes an AI call. */
export function suggestCrossDocumentLinks(graph:KnowledgeGraphSnapshot,sourceId:string):GraphLinkSuggestion[]{
  const anchor=graph.nodes.find(n=>n.id===sourceId);
  if(!anchor||anchor.needsReview)return [];
  const linked=new Set<string>();
  for(const e of graph.edges){
    if(e.sourceId===sourceId)linked.add(e.targetId);
    if(e.targetId===sourceId)linked.add(e.sourceId);
  }
  const source=evidence(anchor),anchorTitle=normalize(anchor.title),anchorQuote=normalize(anchor.evidence);
  const found:GraphLinkSuggestion[]=[];
  for(const n of graph.nodes){
    if(n.documentId===anchor.documentId||n.needsReview||linked.has(n.id)||
      anchor.sourceHash===n.sourceHash)continue;
    const target=evidence(n),targetTitle=normalize(n.title),targetQuote=normalize(n.evidence);
    const basis=anchorTitle===targetTitle&&useful(anchorTitle)?"same-title":"shared-phrase";
    const match=basis==="same-title"?anchorTitle:
      [anchorTitle,targetTitle].find(term=>useful(term)&&hasPhrase(anchorQuote,term)&&hasPhrase(targetQuote,term));
    if(!match)continue;
    const candidate={source,target,basis,match} as const;
    found.push({...candidate,fingerprint:createHash("sha256")
      .update(JSON.stringify([candidate,anchor.updatedAt,n.updatedAt])).digest("hex")});
  }
  return found.sort((a,b)=>Number(b.basis==="same-title")-Number(a.basis==="same-title")||
    b.match.length-a.match.length||(a.target.id<b.target.id?-1:a.target.id===b.target.id?0:1))
    .slice(0,suggestionLimit);
}
