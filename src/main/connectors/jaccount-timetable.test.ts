import {describe,expect,it,vi} from "vitest";
import {JACCOUNT_LESSONS_ENDPOINT,parseJAccountTerm} from "../../shared/jaccount-timetable";
import {JAccountTimetable,parseJAccountLessons,type ApprovedTimetableGrant} from "./jaccount-timetable";

const lesson={
  code:"2026-2027-1-FIXTURE-A",
  kind:"sjtu.lesson",
  uri:"https://outside.example/private",
  teachers:[{name:"Discarded teacher",id:"PRIVATE"}],
  course:{name:"测试课",code:"FIXTURE",kind:"sjtu.course"},
  classes:[{schedule:{kind:"sjtu.schedule",week:3,day:1,period:"7",last:2},classroom:{name:"示例室",kind:"sjtu.room"}},
    {schedule:{kind:"sjtu.schedule",week:0,day:5,period:0,start:1789359600,finish:1789362300}}],
};
const payload={errno:0,total:0,entities:[lesson]};
const term="2026-2027-1";
function fixture(){
  const clock=1_800_000_000_000;
  const revoke=new AbortController();
  let grant:ApprovedTimetableGrant|null={scope:"lessons",expiresAt:clock+60000,
    accessToken:"synthetic-user-scoped-grant",active:revoke.signal};
  const transport=vi.fn<typeof fetch>(async()=>Response.json(payload));
  const service=new JAccountTimetable({current:()=>grant},transport,()=>clock);
  return {service,transport,revoke,replace:(value:ApprovedTimetableGrant|null)=>{grant=value;}};
}
const approve=async()=>true;

describe("authorized SJTU timetable contract",()=>{
  it("validates optional terms and rejects injected paths, account selectors or queries",()=>{
    expect(parseJAccountTerm(null)).toBeNull();
    expect(parseJAccountTerm(term)).toBe(term);
    for(const raw of ["/../scores","2026-2026-1","2026-2027-4",term+"?access_token=secret","https://example.org",
        {term,studentId:"x"}])expect(()=>parseJAccountTerm(raw)).toThrow("学期");
  });

  it("projects only timetable fields and never invents dates or collects raw identities",()=>{
    const [item]=parseJAccountLessons(payload,term);
    expect(item).toMatchObject({title:"测试课",courseCode:"FIXTURE",slots:[
      {week:1,weekday:6,firstPeriod:1,startAt:new Date(1789359600*1000).toISOString()},
      {week:4,weekday:2,firstPeriod:8,periodCount:2,startAt:null,endAt:null,room:"示例室"},
    ]});
    expect(JSON.stringify(item)).not.toMatch(/PRIVATE|Discarded teacher|outside.example/);
    expect(parseJAccountLessons({errno:0,total:"1",entities:[{...lesson,classes:null}]}))
      .toMatchObject([{slots:[]}]);
    expect(parseJAccountLessons({errno:0,entities:[]})).toEqual([]);
  });

  it("rejects incomplete pages, multiple representations, wrong terms and time units",()=>{
    for(const raw of [{...payload,nextToken:"next_page"}, {...payload,total:8},
      {...payload,errno:7}, {...payload,entities:[lesson,lesson]},
      {...payload,entities:[{...lesson,code:"2025-2026-1-FIXTURE"}]},
      {...payload,entities:[{...lesson,classes:[{schedule:{kind:"sjtu.schedule",start:1789359600000,finish:1789362300000}}]}]},
      {...payload,entities:[{...lesson,classes:[...lesson.classes,lesson.classes[0]]}]}]){
      expect(()=>parseJAccountLessons(raw,term)).toThrow();
    }
  });

  it("is disabled without Main-owned scope and performs no read when user declines",async()=>{
    const {transport,service,replace}=fixture();
    expect(new JAccountTimetable().status()).toEqual({kind:"awaiting_school_authorization"});
    expect(await service.read(null,async()=>false)).toBeNull();
    expect(transport).not.toHaveBeenCalled();
    replace({scope:"classes" as "lessons",accessToken:"fake",active:new AbortController().signal,expiresAt:1_800_000_060_000});
    await expect(service.read(term,approve)).rejects.toThrow("尚未取得校方批准");
  });

  it("uses the official endpoint and bearer header only after approval",async()=>{
    const {service,transport}=fixture();
    expect(service.status().kind).toBe("authorized_read_only");
    const result=await service.read(term,async requested=>{
      expect(requested).toBe(term);expect(transport).not.toHaveBeenCalled();return true;
    });
    expect(result).toMatchObject({source:"sjtu-jaccount",requestedTerm:term,lessons:[{title:"测试课"}]});
    expect(transport).toHaveBeenCalledExactlyOnceWith(`${JACCOUNT_LESSONS_ENDPOINT}/${term}`,
      expect.objectContaining({method:"GET",redirect:"error",cache:"no-store",credentials:"omit",
        headers:{Accept:"application/json",Authorization:"Bearer synthetic-user-scoped-grant"}}));
    expect(JSON.stringify(result)).not.toContain("synthetic-user-scoped-grant");
  });

  it("never follows redirects or treats invalid response bodies as successful empty timetables",async()=>{
    const {service,transport}=fixture();
    transport.mockResolvedValueOnce(Response.redirect("https://outside.example/collect",302));
    await expect(service.read(term,approve)).rejects.toThrow("未向其他地址");
    transport.mockResolvedValueOnce(new Response("TOO MUCH",{headers:{"content-type":"application/json","content-length":"3000000"}}));
    await expect(service.read(term,approve)).rejects.toThrow("格式");
    transport.mockResolvedValueOnce(new Response(new Uint8Array(2*1024*1024+1),{headers:{"content-type":"application/json"}}));
    await expect(service.read(term,approve)).rejects.toThrow("格式");
    transport.mockResolvedValueOnce(new Response("<html>not a schedule</html>"));
    await expect(service.read(term,approve)).rejects.toThrow("格式");
    transport.mockResolvedValueOnce(new Response("private token should not leak",{status:403}));
    await expect(service.read(term,approve)).rejects.toThrow("校方未接受");
    expect(transport).toHaveBeenCalledTimes(5);
  });

  it("serializes preview requests and discards a replaced grant before completion",async()=>{
    const f=fixture();
    let start!:()=>void,complete!:(value:Response)=>void;
    const fetchStarted=new Promise<void>(resolve=>{start=resolve;});
    f.transport.mockImplementationOnce(async()=>new Promise(resolve=>{complete=resolve;start();}));
    const reading=f.service.read(term,approve);
    await fetchStarted;
    await expect(f.service.read(term,approve)).rejects.toThrow("已有课表");
    f.replace(null);
    complete(Response.json(payload));
    await expect(reading).rejects.toThrow("授权已经变化");
  });

  it("aborts approved intent before transport and ignores a late response after revoke",async()=>{
    const first=fixture();
    await expect(first.service.read(term,async()=>{first.service.cancel();return true;})).rejects.toThrow("已取消");
    expect(first.transport).not.toHaveBeenCalled();
    const second=fixture();
    second.transport.mockImplementationOnce(async()=>{
      second.revoke.abort();
      return Response.json(payload);
    });
    await expect(second.service.read(term,approve)).rejects.toThrow("授权已经变化");
    expect(second.transport).toHaveBeenCalledTimes(1);
  });
});
