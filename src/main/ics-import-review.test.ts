import {afterEach,describe,expect,it,vi} from "vitest";
import {ICSImportReview} from "./ics-import-review";

const opened:ICSImportReview[]=[];
afterEach(()=>{for(const review of opened.splice(0))review.clear();vi.useRealTimers();});
const create=(now?:()=>number)=>{
  const review=new ICSImportReview(now);
  opened.push(review);
  return review;
};
const data=(filename:string)=>({filename,events:[
  {title:filename,day:"2026-12-08",startMinute:540,durationMinutes:60,sourceUid:filename},
]});
const choose=(review:ICSImportReview,owner:number,filename:string)=>
  review.preview(owner,async()=>filename,async path=>data(path),()=>true);
const deferred=<T>()=>{
  let resolve!:(value:T)=>void,reject!:(reason:unknown)=>void;
  const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});
  return {promise,resolve,reject};
};

describe("Main-owned ICS import confirmation",()=>{
  it("binds confirm and cancel to the original window and exact approval",async()=>{
    const review=create(),preview=(await choose(review,1,"first.ics"))!;
    const write=vi.fn().mockReturnValue({added:1});
    expect(review.cancel(2,preview.approvalId)).toBe(false);
    expect(review.cancel(1,"old-id")).toBe(false);
    expect(()=>review.confirm(2,preview.approvalId,write)).toThrow("expired");
    expect(()=>review.confirm(1,"old-id",write)).toThrow("expired");
    expect(write).not.toHaveBeenCalled();
    preview.events[0].title="changed after preview";
    expect(review.confirm(1,preview.approvalId,write)).toEqual({added:1});
    expect(write).toHaveBeenCalledExactlyOnceWith(data("first.ics").events);
    expect(()=>review.confirm(1,preview.approvalId,write)).toThrow("expired");
  });

  it("consumes the approval before attempting a write that fails",async()=>{
    const review=create(),preview=(await choose(review,1,"first.ics"))!;
    const write=vi.fn(()=>{throw Error("overlapping study block");});
    expect(()=>review.confirm(1,preview.approvalId,write)).toThrow("overlapping");
    expect(()=>review.confirm(1,preview.approvalId,write)).toThrow("expired");
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("discards the old approval on reselection (even if the new dialog is cancelled)",async()=>{
    const review=create(),preview=(await choose(review,1,"original.ics"))!;
    const load=vi.fn(async()=>data("should not read"));
    expect(await review.preview(1,async()=>null,load,()=>true)).toBeNull();
    expect(load).not.toHaveBeenCalled();
    expect(()=>review.confirm(1,preview.approvalId,vi.fn())).toThrow("expired");
    const next=(await choose(review,1,"next.ics"))!;
    expect(review.cancel(1,next.approvalId)).toBe(true);
    expect(review.cancel(1,next.approvalId)).toBe(false);
  });

  it("ignores an older dialog returning after the new preview",async()=>{
    const review=create(),dialog=deferred<string|null>(),read=vi.fn(async path=>data(path));
    const older=review.preview(1,()=>dialog.promise,read,()=>true);
    const later=(await choose(review,1,"second.ics"))!;
    dialog.resolve("first.ics");
    expect(await older).toBeNull();
    expect(read).not.toHaveBeenCalled();
    expect(review.confirm(1,later.approvalId,events=>events[0].title)).toBe("second.ics");
  });

  it.each([false,true])("discards an in-flight read after window invalidation (reject=%s)",async fails=>{
    const review=create(),file=deferred<ReturnType<typeof data>>(),started=deferred<void>();
    const old=review.preview(1,async()=>"first.ics",()=>{
      started.resolve();
      return file.promise;
    },()=>true);
    await started.promise;
    review.clear(1);
    const later=(await choose(review,2,"second.ics"))!;
    review.clear(1); // A late lifecycle event for the old window is harmless.
    if(fails)file.reject(Error("stale read failure"));
    else file.resolve(data("first.ics"));
    expect(await old).toBeNull();
    expect(review.confirm(2,later.approvalId,events=>events[0].title)).toBe("second.ics");
  });

  it("does not read a selected path after the original document has gone away",async()=>{
    const review=create(),dialog=deferred<string|null>(),load=vi.fn(async()=>data("unused"));
    let live=true;
    const old=review.preview(1,()=>dialog.promise,load,()=>live);
    live=false;
    dialog.resolve("first.ics");
    expect(await old).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it("expires at the deadline and drops the snapshot if the clock moves back",async()=>{
    vi.useFakeTimers();
    const review=create(),preview=(await choose(review,1,"first.ics"))!;
    await vi.advanceTimersByTimeAsync(120_000);
    vi.setSystemTime(new Date(preview.expiresAt).getTime()-1);
    expect(()=>review.confirm(1,preview.approvalId,vi.fn())).toThrow("expired");
  });
});
