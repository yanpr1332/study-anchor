import {describe,expect,it,vi} from "vitest";
import {TaskCSVReview} from "./task-csv-review";
import {LocalStore} from "./local-store";

describe("Main-owned CSV review",()=>{
  it("rejects a different window, mutated or replayed requests, and persists only the reviewed rows",()=>{
    const review=new TaskCSVReview(),db=new LocalStore(":memory:");
    try{
      const input={csv:"Name,Private,When\nExact task,omit,2026-12-08",mapping:{title:0,due_date:2}};
      const p=review.preview(1,input);
      expect(db.listTasks()).toEqual([]);
      const writer=vi.fn((rows:Parameters<LocalStore["importReviewedPersonalTasks"]>[0])=>db.importReviewedPersonalTasks(rows));
      expect(()=>review.commit(2,p.id,writer)).toThrow("已失效");
      expect(()=>review.commit(1,{id:p.id,rows:p.rows},writer)).toThrow("已失效");
      p.rows[0].title="Changed after preview";
      expect(review.commit(1,p.id,writer)).toEqual({created:1,skipped:0});
      expect(db.listTasks()).toMatchObject([{title:"Exact task",description:"",dueDate:"2026-12-08"}]);
      expect(()=>review.commit(1,p.id,writer)).toThrow("已失效");
      expect(writer).toHaveBeenCalledTimes(1);
    }finally{review.clear();db.close();}
  });
  it("invalidates replaced, canceled or expired previews and never writes an invalid batch",()=>{
    let time=1;
    const review=new TaskCSVReview(()=>time),writer=vi.fn(()=>({created:1,skipped:0}));
    const input={csv:"Title\nKeep",mapping:{title:0}};
    try{
      let p=review.preview(1,input);
      expect(()=>review.preview(1,{csv:"Title,Date\nGood,2026-12-08\nOther,invalid",mapping:{title:0,due_date:1}})).toThrow("第 2 条");
      expect(()=>review.commit(1,p.id,writer)).toThrow("已失效");
      p=review.preview(1,input);review.clear(1);
      expect(()=>review.commit(1,p.id,writer)).toThrow("已失效");
      p=review.preview(1,input);time+=300_000;
      expect(()=>review.commit(1,p.id,writer)).toThrow("已失效");
      expect(writer).not.toHaveBeenCalled();
    }finally{review.clear();}
  });
});
