import {CHOICE_OPTION_MAX,requireKnowledgeId} from "./knowledge-model";
export const MAX_REVIEW_MISTAKES=500;

export interface ReviewMistakeSave {
  cardId:string;
  expectedUpdatedAt:string;
  wrongChoice:string;
}
export interface ReviewMistake {
  id:string;
  cardId:string;
  documentTitle:string;
  question:string;
  wrongChoice:string;
  correctAnswer:string;
  evidence:string;
  sourceOrdinal:number;
  sourcePage:number|null;
  createdAt:string;
  canGenerate:boolean;
}
export const REVIEW_MISTAKE_ERRORS={
  stale:"题目或原文已变化，请刷新后重新作答。",
  invalid:"只能保存这道单选题实际存在的错误选项。",
  full:"本机错题本已满，请先删除不需要的记录。",
  unavailable:"这条错题已删除，或题目和原文已改动，无法用旧记录生成新题。",
  repeated:"新题与旧题相同，请改写题目后再保存。",
} as const;

export function parseReviewMistakeSave(raw:unknown):ReviewMistakeSave{
  if(!raw||typeof raw!=="object"||Array.isArray(raw))throw Error(REVIEW_MISTAKE_ERRORS.invalid);
  const v=raw as Record<string,unknown>;
  if(Object.keys(v).sort().join(",")!=="cardId,expectedUpdatedAt,wrongChoice"||
    typeof v.expectedUpdatedAt!=="string"||v.expectedUpdatedAt.length!==24||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(v.expectedUpdatedAt)||
    Number.isNaN(Date.parse(v.expectedUpdatedAt))||
    typeof v.wrongChoice!=="string"||!v.wrongChoice.trim()||v.wrongChoice.length>CHOICE_OPTION_MAX||
    /[\x00-\x1f\x7f]/u.test(v.wrongChoice))throw Error(REVIEW_MISTAKE_ERRORS.invalid);
  return {cardId:requireKnowledgeId(v.cardId),expectedUpdatedAt:v.expectedUpdatedAt,wrongChoice:v.wrongChoice};
}

export function sameReviewQuestion(a:string,b:string):boolean{
  const normalize=(text:string)=>text.normalize("NFKC").toLowerCase().replace(/[\p{P}\s]+/gu,"");
  return normalize(a)===normalize(b);
}
