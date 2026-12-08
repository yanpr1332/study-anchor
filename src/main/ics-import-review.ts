import {randomUUID} from "node:crypto";
import type {FixedEventDraft,ICSPreview} from "../shared/fixed-calendar-model";

type LoadResult={filename:string;events:FixedEventDraft[]};
type Review={
  id:string;expires:number;events:FixedEventDraft[];timer:ReturnType<typeof setTimeout>;
};
type Request={owner:number;review?:Review};
const REVIEW_MS=120_000;

/** One Main-owned snapshot of a file selected and reviewed in the same window. */
export class ICSImportReview {
  private current:Request|null=null;
  constructor(private readonly now=()=>Date.now()){}

  async preview(owner:number,pick:()=>Promise<string|null>,load:(path:string)=>Promise<LoadResult>,
    isOwnerCurrent:()=>boolean):Promise<ICSPreview|null>{
    if(!isOwnerCurrent())return null;
    this.clear();
    const request:Request={owner};
    this.current=request;
    const active=()=>this.current===request&&isOwnerCurrent();
    try{
      const path=await pick();
      if(path===null||!active())return null;
      const {filename,events}=await load(path);
      if(!active())return null;
      const id=randomUUID(),expires=this.now()+REVIEW_MS;
      const timer=setTimeout(()=>{if(this.current===request)this.clear(owner);},REVIEW_MS);
      timer.unref();
      request.review={id,expires,events,timer};
      return {approvalId:id,expiresAt:new Date(expires).toISOString(),filename,events:structuredClone(events)};
    }catch(error){
      if(!active())return null; // A late failure cannot affect a newer preview.
      throw error;
    }finally{
      if(this.current===request&&!request.review)this.clear(owner);
    }
  }

  confirm<Result>(owner:number,id:unknown,write:(events:readonly FixedEventDraft[])=>Result):Result{
    const review=this.match(owner,id);
    if(!review)throw Error("ICS preview expired; select and review the file again");
    this.clear(owner); // Consume before writing, including on an import error.
    return write(review.events);
  }

  cancel(owner:number,id:unknown):boolean{
    if(!this.match(owner,id))return false;
    this.clear(owner);
    return true;
  }

  clear(owner?:number):void{
    const request=this.current;
    if(!request||(owner!==undefined&&request.owner!==owner))return;
    if(request.review)clearTimeout(request.review.timer);
    this.current=null;
  }

  private match(owner:number,id:unknown):Review|null{
    const request=this.current,review=request?.review;
    if(!request||!review||request.owner!==owner||review.id!==id)return null;
    if(review.expires<=this.now()){this.clear(owner);return null;}
    return review;
  }
}
