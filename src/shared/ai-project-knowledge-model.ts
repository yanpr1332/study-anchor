import {parseAIApprovalId} from "./ai-model";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export interface AIProjectKnowledgePrepareInput{
  projectId:string;documentIds:string[];question:string;
}
export interface AIProjectKnowledgeCitation{
  evidenceId:string;documentId:string;documentTitle:string;documentRevision:number;
  ordinal:number;pageNumber:number|null;excerpt:string;
}
export interface AIProjectKnowledgeAccepted{
  status:"answered"|"insufficient_evidence";answer:string;
  citations:AIProjectKnowledgeCitation[];providerModel:string;
  usage:{inputTokens:number|null;outputTokens:number|null};
}
export function parseAIProjectKnowledgePrepare(raw:unknown):AIProjectKnowledgePrepareInput{
  if(!raw||typeof raw!=="object"||Array.isArray(raw))
    throw Error("Invalid AI project knowledge request");
  const x=raw as Record<string,unknown>;
  if(Object.keys(x).sort().join(",")!=="documentIds,projectId,question"||
    typeof x.projectId!=="string"||!UUID.test(x.projectId)||
    !Array.isArray(x.documentIds)||x.documentIds.length<1||x.documentIds.length>5||
    !x.documentIds.every(id=>typeof id==="string"&&UUID.test(id))||
    new Set((x.documentIds as string[]).map(id=>id.toLowerCase())).size!==x.documentIds.length||
    typeof x.question!=="string"||x.question.length>1500||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(x.question)||!x.question.trim())
    throw Error("Choose one to five knowledge documents and enter a question of at most 1,500 characters");
  return {projectId:x.projectId.toLowerCase(),
    documentIds:(x.documentIds as string[]).map(id=>id.toLowerCase()),
    question:x.question.trim()};
}
/** Strictly parse provider JSON and bind every citation to evidence Main supplied. */
export function parseAIProjectKnowledgeResponse(raw:unknown,evidenceIds:readonly string[]):
  {status:"answered"|"insufficient_evidence";answer:string;citationIds:string[]}{
  if(typeof raw!=="string"||raw.length>9000)throw Error("AI knowledge answer was invalid");
  let parsed:unknown;
  try{parsed=JSON.parse(raw);}catch{throw Error("AI returned non-JSON knowledge data");}
  if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))
    throw Error("AI knowledge answer must be a JSON object");
  const x=parsed as Record<string,unknown>;
  if(Object.keys(x).sort().join(",")!=="answer,citations,status"||
    (x.status!=="answered"&&x.status!=="insufficient_evidence")||
    typeof x.answer!=="string"||!x.answer.trim()||x.answer.length>4000||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(x.answer)||
    !Array.isArray(x.citations)||x.citations.length>6||
    !x.citations.every(id=>typeof id==="string"&&/^E[1-6]$/.test(id)))
    throw Error("AI knowledge answer contained an invalid status, answer or citation list");
  const citationIds=x.citations as string[];
  if(new Set(citationIds).size!==citationIds.length||
    citationIds.some(id=>!evidenceIds.includes(id))||
    (x.status==="answered"&&citationIds.length===0)||
    (x.status==="insufficient_evidence"&&citationIds.length!==0))
    throw Error("AI knowledge answer cited unknown evidence or omitted required citations");
  return {status:x.status,answer:x.answer.trim(),citationIds};
}
