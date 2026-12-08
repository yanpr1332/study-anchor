import {randomUUID} from "node:crypto";
import {parseTaskCSVPreviewInput,type TaskCSVRow,type TaskCSVPreview,type TaskCSVImportResult} from "../shared/task-csv";

/** Main owns one exact, short-lived map of importable fields. The renderer
 * cannot supply modified rows, paths or extra fields at confirmation. */
export class TaskCSVReview {
  private stage:{owner:number;id:string;expires:number;rows:TaskCSVRow[];timer:ReturnType<typeof setTimeout>}|null=null;
  constructor(private readonly now=()=>Date.now()){}
  preview(owner:number,input:unknown):TaskCSVPreview{
    this.clear();
    const rows=parseTaskCSVPreviewInput(input),id=randomUUID(),expires=this.now()+5*60_000;
    const timer=setTimeout(()=>{if(this.stage?.id===id)this.clear();},5*60_000);
    timer.unref();
    this.stage={owner,id,rows,expires,timer};
    return {id,rows:structuredClone(rows)};
  }
  commit(owner:number,id:unknown,write:(rows:readonly TaskCSVRow[])=>TaskCSVImportResult):TaskCSVImportResult{
    const s=this.stage;
    if(!s||s.owner!==owner||s.id!==id||s.expires<=this.now())throw Error("CSV 预览已失效，请重新预览。");
    this.clear();
    return write(s.rows);
  }
  clear(owner?:number){
    if(!this.stage||(owner!==undefined&&this.stage.owner!==owner))return;
    clearTimeout(this.stage.timer);
    this.stage=null;
  }
}
