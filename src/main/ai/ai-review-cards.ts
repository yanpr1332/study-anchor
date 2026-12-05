import {sameReviewQuestion,REVIEW_MISTAKE_ERRORS,type ReviewMistake} from "../../shared/review-mistake-model";
import {parseAIApprovalId,type AIPreview} from "../../shared/ai-model";
import {AI_REVIEW_ERRORS,buildAIReviewRequest,parseAIReviewCandidate,parseAIReviewPrepare,
  type AIReviewDraft,type AIReviewPrepare} from "../../shared/knowledge-ai-card";
import type {KnowledgePassage,KnowledgeReviewCard} from "../../shared/knowledge-model";
import type {KnowledgeStore} from "../knowledge-store";
import type {AIService} from "./ai-service";

const SCOPE="knowledge-review-card";
const DRAFT_TTL_MS=30*60_000;
type Selection={request:AIReviewPrepare;passage:KnowledgePassage;id:string;excerpt:string;expires:number;mistake?:ReviewMistake};
type Draft={source:Selection;value:AIReviewDraft;expires:number};

/** Main owns the exact source, prompt, one-use approval, result shape and citation. */
export class AIReviewCards {
  private pending:Selection|null=null;
  private running:Selection|null=null;
  private draft:Draft|null=null;
  constructor(private readonly ai:Pick<AIService,"prepare"|"confirm"|"cancelScope">,
    private readonly knowledge:Pick<KnowledgeStore,"getPassage"|"createCard"|"requireReviewMistakeSource">,
    private readonly now=()=>new Date()){}

  private read(selection:AIReviewPrepare,expected?:KnowledgePassage):KnowledgePassage{
    let current:KnowledgePassage;
    try{current=this.knowledge.getPassage(selection.documentId,selection.ordinal);}
    catch{throw Error(AI_REVIEW_ERRORS.sourceChanged);}
    if(current.revision!==selection.revision||(expected&&
      (current.body!==expected.body||current.pageNumber!==expected.pageNumber)))
      throw Error(AI_REVIEW_ERRORS.sourceChanged);
    return current;
  }

  private verify(selection:Selection):void{
    if(selection.mistake)this.knowledge.requireReviewMistakeSource(selection.mistake.id);
    this.read(selection.request,selection.passage);
  }

  prepare(raw:unknown):AIPreview{
    const input=parseAIReviewPrepare(raw);
    const fromMistake="mistakeId" in input?this.knowledge.requireReviewMistakeSource(input.mistakeId):null;
    const request:AIReviewPrepare="mistakeId" in input?{
      documentId:fromMistake!.passage.documentId,ordinal:fromMistake!.passage.ordinal,
      revision:fromMistake!.passage.revision,kind:input.kind,
    }:input;
    const passage=fromMistake?.passage??this.read(request);
    const {prompt,excerpt}=buildAIReviewRequest(passage,request.kind,fromMistake?.record);
    const preview=this.ai.prepare(prompt,this.now(),SCOPE);
    this.draft=null;
    this.pending={id:preview.approvalId,request,passage,excerpt,mistake:fromMistake?.record,expires:Date.parse(preview.expiresAt)};
    return preview;
  }

  cancel(raw?:unknown):void{
    // A renderer may discard only its own still-current request, not another panel's.
    // Undefined is reserved for trusted app shutdown and credential changes.
    const id=raw===undefined?undefined:parseAIApprovalId(raw);
    const same=(entry?:{id:string}|null)=>!!entry&&(id===undefined||entry.id===id);
    const cancelAI=same(this.pending)||same(this.running);
    if(same(this.pending))this.pending=null;
    if(same(this.running))this.running=null;
    if(same(this.draft?.value))this.draft=null;
    if(cancelAI)this.ai.cancelScope(SCOPE);
  }

  async confirm(raw:unknown):Promise<AIReviewDraft>{
    const id=parseAIApprovalId(raw),pending=this.pending;
    if(!pending||pending.id!==id)throw Error(AI_REVIEW_ERRORS.expired);
    if(this.now().getTime()>=pending.expires){this.cancel(id);throw Error(AI_REVIEW_ERRORS.expired);}
    try{this.verify(pending);}
    catch(error){this.cancel(id);throw error;}
    this.pending=null;this.running=pending;
    const verify=()=>{
      if(this.running!==pending)throw Error(AI_REVIEW_ERRORS.expired);
      this.verify(pending);
    };
    try{
      const reply=await this.ai.confirm(id,this.now(),verify,SCOPE);
      verify();
      let parsed;
      try{parsed=parseAIReviewCandidate(reply.text,pending.excerpt,pending.request.kind);}
      catch{throw Error(AI_REVIEW_ERRORS.invalidDraft);}
      if(!pending.passage.body.includes(parsed.evidenceQuote))throw Error(AI_REVIEW_ERRORS.invalidDraft);
      const value={...parsed,kind:pending.request.kind,id,sourceExcerpt:pending.excerpt};
      this.draft={value,source:pending,expires:this.now().getTime()+DRAFT_TTL_MS};
      return value;
    }finally{if(this.running===pending)this.running=null;}
  }

  save(raw:unknown):KnowledgeReviewCard{
    if(!raw||typeof raw!=="object"||Array.isArray(raw))throw Error("Invalid review card confirmation");
    const input=raw as Record<string,unknown>,id=parseAIApprovalId(input.id),draft=this.draft;
    if(!draft||id!==draft.value.id||this.now().getTime()>=draft.expires)
      throw Error(AI_REVIEW_ERRORS.expired);
    const choice=draft.value.kind==="choice";
    const keys=choice?"answer,confirmation,distractors,id,question":"answer,confirmation,id,question";
    if(Object.keys(input).sort().join(",")!==keys||
      input.confirmation!=="REVIEWED_SOURCE_AND_ANSWERS")throw Error("Invalid review card confirmation");
    const {passage,request}=draft.source;
    this.verify(draft.source);
    if(draft.source.mistake&&typeof input.question==="string"&&
      sameReviewQuestion(draft.source.mistake.question,input.question))
      throw Error(REVIEW_MISTAKE_ERRORS.repeated);
    const card=this.knowledge.createCard({documentId:request.documentId,sourceOrdinal:request.ordinal,
      question:input.question,answer:input.answer,...(choice?{distractors:input.distractors}:{})},
      this.now(),{revision:passage.revision,quote:draft.value.evidenceQuote});
    this.draft=null;
    return card;
  }
}
