import {parseMailTriage,type MailTriage} from "./mail-ai";

export const MAIL_FOLDER_AI_MAX=3;
export const MAIL_FOLDER_AI_SCOPE_TTL=5*60_000;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export interface MailFolderAIResult{
  model:string;
  items:Array<{id:string;triage:MailTriage}>;
}
export function parseMailFolderAISelection(input:unknown):string[]{
  if(!Array.isArray(input)||input.length<1||input.length>MAIL_FOLDER_AI_MAX)
    throw Error("请从当前文件夹明确选择 1 至 3 封邮件。");
  const ids=Array.from(input);
  if(ids.some(x=>typeof x!=="string"||!uuid.test(x))||new Set(ids).size!==ids.length)
    throw Error("选中的邮件标识无效或重复。");
  return ids as string[];
}
export function parseMailFolderAIResult(raw:unknown,ids:readonly string[]):MailFolderAIResult["items"]{
  if(typeof raw!=="string"||raw.length>4000)throw Error("邮件分类返回格式无效。");
  try{
    const result=JSON.parse(raw);
    if(!result||typeof result!=="object"||Object.keys(result).join(",")!=="items"||
      !Array.isArray(result.items)||result.items.length!==ids.length)throw Error();
    const seen=new Set<number>();
    const items:MailFolderAIResult["items"]=new Array(ids.length);
    for(const item of result.items){
      if(!item||Array.isArray(item)||typeof item!=="object"||Object.keys(item).sort().join(",")!=="ref,triage"||
        !Number.isInteger(item.ref)||item.ref<1||item.ref>ids.length||seen.has(item.ref))throw Error();
      seen.add(item.ref);
      items[item.ref-1]={id:ids[item.ref-1],triage:parseMailTriage(item.triage)};
    }
    return items;
  }catch{throw Error("邮件分类返回格式或引用无效，请核对 API 用量。");}
}
