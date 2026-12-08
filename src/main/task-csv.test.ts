import {describe,expect,it} from "vitest";
import {exportTaskCSV,inspectTaskCSVColumns,parseTaskCSV,TASK_CSV_HEADER} from "../shared/task-csv";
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


describe("explicit task CSV field mapping",()=>{
  const csv='日期,分类,名称,说明,进度,开始时刻,重复列名,重复列名\n2026-12-08,ignore,"写总结,初稿","一行\n二行",进行中,07:00,keep,do not copy';
  it("maps only explicitly selected indexes, with quoted cells and duplicate header names",()=>{
    expect(inspectTaskCSVColumns(csv)).toEqual({headers:["日期","分类","名称","说明","进度","开始时刻","重复列名","重复列名"],template:false});
    expect(parseTaskCSV(csv,{title:2,description:3,due_date:0,due_time:5,status:4})).toEqual([{
      title:"写总结,初稿",description:"一行\n二行",dueDate:"2026-12-08",dueMinute:420,priority:"normal",status:"in_progress",
    }]);
    expect(parseTaskCSV(csv,{title:6})).toEqual([{
      title:"keep",description:"",dueDate:null,priority:"normal",status:"todo",
    }]);
    expect(parseTaskCSV("Name,Other\n'=literal,private",{title:0})[0].title).toBe("'=literal");
  });
  it("fails closed on invalid mappings, malformed data, or rows with missing fields",()=>{
    for(const mapping of [null,{}, {title:0,description:0},{title:-1},{title:8},
      {title:"0"},{title:2,attachment:1}])expect(()=>parseTaskCSV(csv,mapping)).toThrow();
    expect(()=>parseTaskCSV(csv,{title:2,due_time:5})).toThrow("第 1 条");
    expect(()=>parseTaskCSV("title,note\nvalid,a\ninvalid",{title:0})).toThrow("第 2 条");
    expect(()=>inspectTaskCSVColumns(Array(33).fill("a").join(",")+"\n"+Array(33).fill("b").join(","))).toThrow("32");
  });
});
