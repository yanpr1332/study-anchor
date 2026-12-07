import {randomUUID} from "node:crypto";
import type {ContextSnapshot} from "./ai-project-context";
import type {SharedCloudClient} from "../cloud/supabase-client";

type Authority=Pick<SharedCloudClient,"aiAssignedTaskScope">;
type Scope=Awaited<ReturnType<Authority["aiAssignedTaskScope"]>>;
const stale="所选小组任务已变化、过期或不再有权访问，请重新加载。";
type Item={row:Scope["rows"][number];source:ContextSnapshot};

export class ProjectTeamTasks{
  private generation=0;
  private current:{scope:Scope;items:Item[];expires:number}|null=null;
  constructor(private readonly authority:Authority,private readonly now=()=>Date.now()){}
  clear(){this.generation++;this.current=null;}

  async load(workspace:unknown):Promise<void>{
    this.clear();
    const generation=this.generation,scope=await this.authority.aiAssignedTaskScope(workspace);
    if(generation!==this.generation||!scope.isCurrent())throw Error(stale);
    this.current={scope,expires:this.now()+5*60_000,items:scope.rows.map(row=>{
      const id=randomUUID();
      const source:ContextSnapshot={sourceType:"team-task-window",sourceId:id,fingerprint:id,
        title:row.title.replace(/[\p{Cc}\p{Cf}]/gu," ").slice(0,120),date:row.dueDate,priority:null,
        teamCompleted:row.completed};
      return {row,source};
    })};
  }

  private ready(){
    const current=this.current;
    if(!current)return null;
    if(current.expires<=this.now()||!current.scope.isCurrent()){this.clear();return null;}
    return current;
  }

  list():ContextSnapshot[]{return this.ready()?.items.map(x=>x.source)??[];}

  async verify(ids:readonly string[]):Promise<void>{
    const state=this.ready();
    if(!state)throw Error(stale);
    const selected=ids.map(id=>state.items.find(x=>x.source.sourceId===id));
    if(selected.some(x=>!x))throw Error(stale);
    try{
      const expected=selected.map(x=>x!.row);
      const checked=await state.scope.read(expected.map(x=>x.id));
      if(this.ready()!==state||checked.length!==expected.length||
        expected.some(original=>!checked.some(row=>original.id===row.id&&original.title===row.title&&
          original.dueDate===row.dueDate&&original.completed===row.completed)))throw Error(stale);
    }catch{
      if(this.current===state)this.clear();
      throw Error(stale);
    }
  }
}
