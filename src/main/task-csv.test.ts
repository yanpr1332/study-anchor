import {describe,expect,it} from "vitest";
import {exportTaskCSV,parseTaskCSV,TASK_CSV_HEADER} from "../shared/task-csv";
import {LocalStore} from "./local-store";
import {taskStatus} from "../shared/local-model";

describe("personal task CSV",()=>{
  it("round-trips Chinese, quotes, newlines, midnight, priority and task status but not Canvas",()=>{
    const src=new LocalStore(":memory:"),dst=new LocalStore(":memory:");
    try{
      const a=src.createTask({title:"=提醒, \"论文\"",description:"第一行\n第二行,有逗号",dueDate:"2026-12-05",
        dueMinute:0,priority:"high",reminderMinutes:[15]});
      src.setTaskStatus({id:a.id,status:"deferred",expectedStatus:"todo"});
      const b=src.createTask({title:"'原样保留"});
      src.setTaskStatus({id:b.id,status:"completed",expectedStatus:"todo"});
      src.importCanvasAssignment("https://canvas.example.test",2,{
        id:5,courseId:6,name:"Private Canvas",dueAt:null,htmlUrl:null,pointsPossible:null,
      });
      const {csv,count}=exportTaskCSV(src.listTasks());
      expect(count).toBe(2);
      expect(csv).toContain("\"'=提醒");
      expect(csv).not.toContain("Private Canvas");
      expect(dst.importPersonalTaskCSV(csv)).toEqual({created:2,skipped:0});
      const rows=dst.listTasks();
      expect(rows.find(t=>t.title===a.title)).toMatchObject({description:a.description,dueDate:a.dueDate,dueMinute:0,priority:"high"});
      expect(rows.find(t=>t.title===a.title)).not.toHaveProperty("reminderMinutes");
      expect(taskStatus(rows.find(t=>t.title===a.title)!)).toBe("deferred");
      expect(taskStatus(rows.find(t=>t.title===b.title)!)).toBe("completed");
      expect(dst.importPersonalTaskCSV(csv)).toEqual({created:0,skipped:2});
    }finally{src.close();dst.close();}
  });

  it("rejects invalid records before writing, skips duplicates without overwriting prior status",()=>{
    const db=new LocalStore(":memory:");
    try{
      const first="test,notes,2026-12-06,23:59,high,in_progress";
      expect(()=>db.importPersonalTaskCSV(TASK_CSV_HEADER+"\n"+first+"\nwrong,,2026-02-30,12:00,normal,todo"))
        .toThrow("第 2 条");
      expect(db.listTasks()).toEqual([]);
      expect(db.importPersonalTaskCSV(TASK_CSV_HEADER+"\n"+first+"\n"+first)).toEqual({created:1,skipped:1});
      expect(db.importPersonalTaskCSV(TASK_CSV_HEADER+"\n"+first.replace(",in_progress",",cancelled")))
        .toEqual({created:0,skipped:1});
      expect(taskStatus(db.listTasks()[0])).toBe("in_progress");
    }finally{db.close();}
  });

  it("refuses malformed quotes, date-free times, unknown status, and oversized inputs",()=>{
    const csv=(line:string)=>TASK_CSV_HEADER+"\n"+line;
    for(const line of ['"broken,,2026-12-06,,high,todo','"quoted"trailing,,,,normal,todo',
      "name,,,12:00,normal,todo","name,,,,normal,constructor","name,,,,normal,todo,extra"])
      expect(()=>parseTaskCSV(csv(line))).toThrow();
    expect(()=>parseTaskCSV(csv("name,,,,normal,todo\n".repeat(201)))).toThrow("200");
    expect(()=>parseTaskCSV("汉".repeat(400000))).toThrow("1 MiB");
  });
});
