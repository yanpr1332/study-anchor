import {parseAIApprovalId,type AIPreview} from "../../shared/ai-model";
import {buildAIGraphEdgeRequest,GRAPH_EDGE_AI_ERRORS,parseAIGraphEdgeDraft,parseAIGraphEdgeSave,parseGraphEdgePair,
  type AIGraphEdgePair,type AIGraphEdgeDraft} from "../../shared/knowledge-ai-graph-edge";
import type {GraphEdge,GraphNode} from "../../shared/knowledge-graph-model";
import type {KnowledgeStore} from "../knowledge-store";
import type {AIService} from "./ai-service";

const SCOPE="knowledge-graph-edge";
type Selection={id:string;pair:AIGraphEdgePair;nodes:readonly[GraphNode,GraphNode];
  request:ReturnType<typeof buildAIGraphEdgeRequest>;expires:number};

export class AIGraphEdges{
  private pending:Selection|null=null;
  private running:Selection|null=null;
  private draft:{source:Selection;value:AIGraphEdgeDraft;expires:number}|null=null;
  constructor(private readonly ai:Pick<AIService,"prepare"|"confirm"|"cancelScope">,
    private readonly kb:Pick<KnowledgeStore,"readGraphAIEndpoints"|"createGraphEdgeFromAI">,private readonly now=()=>new Date()){}

  private verify(source:Selection){
    const current=this.kb.readGraphAIEndpoints(source.pair);
    if(JSON.stringify(current)!==JSON.stringify(source.nodes))throw Error(GRAPH_EDGE_AI_ERRORS.changed);
  }
  prepare(raw:unknown):AIPreview{
    const pair=parseGraphEdgePair(raw),nodes=this.kb.readGraphAIEndpoints(pair);
    const request=buildAIGraphEdgeRequest(nodes),preview=this.ai.prepare(request.prompt,this.now(),SCOPE);
    this.draft=null;
    this.pending={id:preview.approvalId,pair,nodes,request,expires:Date.parse(preview.expiresAt)};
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
  async confirm(raw:unknown):Promise<AIGraphEdgeDraft>{
    const id=parseAIApprovalId(raw),pending=this.pending;
    if(!pending||pending.id!==id)throw Error(GRAPH_EDGE_AI_ERRORS.expired);
    if(this.now().getTime()>=pending.expires){this.cancel(id);throw Error(GRAPH_EDGE_AI_ERRORS.expired);}
    try{this.verify(pending);}
    catch(e){this.cancel(id);throw e;}
    this.pending=null;this.running=pending;
    const verify=()=>{
      if(this.running!==pending)throw Error(GRAPH_EDGE_AI_ERRORS.expired);
      this.verify(pending);
    };
    try{
      const reply=await this.ai.confirm(id,this.now(),verify,SCOPE);
      verify();
      const value=parseAIGraphEdgeDraft(reply.text,pending.request,pending.pair,id);
      if(!pending.nodes[0].evidence.includes(value.sourceQuote)||!pending.nodes[1].evidence.includes(value.targetQuote))
        throw Error(GRAPH_EDGE_AI_ERRORS.invalid);
      this.draft={source:pending,value,expires:this.now().getTime()+30*60_000};
      return value;
    }finally{if(this.running===pending)this.running=null;}
  }
  save(raw:unknown):GraphEdge{
    const entry=this.draft;
    if(!entry||this.now().getTime()>=entry.expires)throw Error(GRAPH_EDGE_AI_ERRORS.expired);
    const {id,relation,note}=parseAIGraphEdgeSave(raw,entry.source.pair);
    if(id!==entry.value.id)throw Error(GRAPH_EDGE_AI_ERRORS.expired);
    this.verify(entry.source);
    const result=this.kb.createGraphEdgeFromAI({...entry.source.pair,relation,note},
      [entry.value.sourceQuote,entry.value.targetQuote],this.now());
    this.draft=null;
    return result;
  }
}
