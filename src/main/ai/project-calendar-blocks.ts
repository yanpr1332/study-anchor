import {randomUUID} from "node:crypto";
import type {ProjectCalendarBusySnapshot} from "../connectors/google-calendar";
import type {ContextSnapshot} from "./ai-project-context";

type Read=()=>Promise<ProjectCalendarBusySnapshot|null>;
const unavailable="外部日历的本机时段已过期或权限变化，请重新加载。";
export class ProjectCalendarBlocks{
  private generation=0;
  private listed:Array<{valid:()=>boolean;items:ContextSnapshot[]}>= [];
  private expires=0;
  constructor(private readonly now=()=>Date.now()){}
  clear(){
    this.generation++;
    this.listed=[];
    this.expires=0;
  }
  async load(readers:Read[]):Promise<void>{
    this.clear();
    const generation=this.generation;
    const reads=await Promise.allSettled(readers.map(read=>read()));
    if(generation!==this.generation)throw Error(unavailable);
    this.expires=this.now()+5*60_000;
    for(const result of reads){
      if(result.status!=="fulfilled"||!result.value?.isCurrent())continue;
      const {provider,events,isCurrent}=result.value;
      this.listed.push({valid:isCurrent,items:events.map(externalTime=>{
        const id=randomUUID();
        return {sourceType:"external-calendar-block",sourceId:id,fingerprint:id,
          title:provider+" 日历时段",date:externalTime.start,priority:null,externalTime};
      })});
    }
  }
  list():ContextSnapshot[]{
    if(this.expires<=this.now()){this.listed=[];return [];}
    this.listed=this.listed.filter(x=>x.valid());
    return this.listed.flatMap(x=>x.items);
  }
}
