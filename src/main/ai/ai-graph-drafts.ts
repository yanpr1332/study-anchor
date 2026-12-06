import {parseAIApprovalId,type AIPreview} from "../../shared/ai-model";
import {buildAIGraphRequest,GRAPH_AI_ERRORS,parseAIGraphDraft,parseAIGraphSave,parseAIGraphSource,
  type AIGraphDraft,type AIGraphSource} from "../../shared/knowledge-ai-graph";
import type {KnowledgePassage} from "../../shared/knowledge-model";
import type {GraphNode} from "../../shared/knowledge-graph-model";
import type {KnowledgeStore} from "../knowledge-store";
import type {AIService} from "./ai-service";

const SCOPE="knowledge-graph-draft";
const DRAFT_TTL_MS=30*60_000;
type Selection={id:string;request:AIGraphSource;passage:KnowledgePassage;excerpt:string;expires:number};

/** Bind one consent to one passage, then require an independent local save. */
export class AIGraphDrafts{
  private pending:Selection|null=null;
  private running:Selection|null=null;
  private draft:{source:Selection;value:AIGraphDraft;expires:number}|null=null;
  constructor(private readonly ai:Pick<AIService,"prepare"|"confirm"|"cancelScope">,
    private readonly kb:Pick<KnowledgeStore,"getPassage"|"createGraphNodeFromAI">,private readonly now=()=>new Date()){}

  private read(request:AIGraphSource,expected?:KnowledgePassage){
    let current:KnowledgePassage;
    try{current=this.kb.getPassage(request.documentId,request.ordinal);}
    catch{throw Error(GRAPH_AI_ERRORS.changed);}
    if(current.revision!==request.revision||(expected&&
      (current.body!==expected.body||current.pageNumber!==expected.pageNumber)))
      throw Error(GRAPH_AI_ERRORS.changed);
    return current;
  }

  prepare(raw:unknown):AIPreview{
    const request=parseAIGraphSource(raw),passage=this.read(request);
    const {prompt,excerpt}=buildAIGraphRequest(passage);
    const preview=this.ai.prepare(prompt,this.now(),SCOPE);
    this.draft=null;
    this.pending={request,passage,excerpt,id:preview.approvalId,expires:Date.parse(preview.expiresAt)};
    return preview;
  }

  cancel(raw?:unknown):void{
    const id=raw===undefined?undefined:parseAIApprovalId(raw);
    const matches=(e?:{id:string}|null)=>!!e&&(id===undefined||e.id===id);
    const active=matches(this.pending)||matches(this.running);
    if(matches(this.pending))this.pending=null;
    if(matches(this.running))this.running=null;
    if(matches(this.draft?.value))this.draft=null;
    if(active)this.ai.cancelScope(SCOPE);
  }

  async confirm(raw:unknown):Promise<AIGraphDraft>{
    const id=parseAIApprovalId(raw),pending=this.pending;
    if(!pending||pending.id!==id)throw Error(GRAPH_AI_ERRORS.expired);
    if(this.now().getTime()>=pending.expires){this.cancel(id);throw Error(GRAPH_AI_ERRORS.expired);}
    try{this.read(pending.request,pending.passage);}
    catch(e){this.cancel(id);throw e;}
    this.pending=null;this.running=pending;
    const verify=()=>{
      if(this.running!==pending)throw Error(GRAPH_AI_ERRORS.expired);
      this.read(pending.request,pending.passage);
    };
    try{
      const reply=await this.ai.confirm(id,this.now(),verify,SCOPE);
      verify();
      const value=parseAIGraphDraft(reply.text,pending.excerpt,id);
      if(!pending.passage.body.includes(value.quote))throw Error(GRAPH_AI_ERRORS.invalid);
      this.draft={source:pending,value,expires:this.now().getTime()+DRAFT_TTL_MS};
      return value;
    }finally{if(this.running===pending)this.running=null;}
  }

  save(raw:unknown):GraphNode{
    const input=parseAIGraphSave(raw),entry=this.draft;
    if(!entry||entry.value.id!==input.id||this.now().getTime()>=entry.expires)
      throw Error(GRAPH_AI_ERRORS.expired);
    const {request,passage}=entry.source;
    this.read(request,passage);
    const result=this.kb.createGraphNodeFromAI({documentId:request.documentId,sourceOrdinal:request.ordinal,
      expectedRevision:request.revision,title:input.title,note:input.note},entry.value.quote,this.now());
    this.draft=null;
    return result;
  }
}
