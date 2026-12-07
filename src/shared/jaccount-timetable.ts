export const JACCOUNT_LESSONS_ENDPOINT = "https://api.sjtu.edu.cn/v1/me/lessons";
export const JACCOUNT_TIMETABLE_SCOPE = "lessons";
export type JAccountTimetableStatus =
  | {kind:"awaiting_school_authorization"}
  | {kind:"authorized_read_only";expiresAt:string};

export interface JAccountClassSlot {
  week:number;
  weekday:number;
  firstPeriod:number;
  periodCount:number|null;
  room:string|null;
  startAt:string|null;
  endAt:string|null;
}
export interface JAccountLesson {
  code:string;
  courseCode:string;
  title:string;
  slots:JAccountClassSlot[];
}
export interface JAccountTimetableSnapshot {
  source:"sjtu-jaccount";
  requestedTerm:string|null;
  readAt:string;
  lessons:JAccountLesson[];
}

/** No arbitrary path, query string, cross-account or non-timetable requests. */
export function parseJAccountTerm(input:unknown):string|null{
  if(input===undefined||input===null||input==="")return null;
  const term=typeof input==="string"?/^(20[0-9]{2})-(20[0-9]{2})-([1-3])$/.exec(input):null;
  if(!term||Number(term[2])!==Number(term[1])+1)
    throw Error("学期编号格式无效，例如 2026-2027-1。");
  return term[0];
}


export interface JAccountTimetableBridge {
  status:()=>Promise<JAccountTimetableStatus>;
  read:(term:string|null)=>Promise<JAccountTimetableSnapshot|null>;
  cancel:()=>Promise<void>;
}
