import {describe,expect,it} from "vitest";
import {parseICS,exportICS} from "./ics-calendar";
import {resolveIanaTime} from "./ics-timezone";
import type {FixedEvent} from "./fixed-calendar-model";

const wrap=(body:string)=>"BEGIN:VCALENDAR\r\nVERSION:2.0\r\n"+body+"END:VCALENDAR\r\n";
const evt=(uid:string,start:string,end:string,extra="")=>
  "BEGIN:VEVENT\r\nUID:"+uid+"\r\nSUMMARY:Course\\, Lab\r\n"+
  "DTSTART"+start+"\r\nDTEND"+end+"\r\n"+extra+"END:VEVENT\r\n";
const sameDay=evt("course-1",":20261111T090000",":20261111T100000");
describe("strict opt-in local ICS support",()=>{
  it("parses floating events, escaped text, folded lines and all-day events",()=>{
    const ics=wrap(sameDay+evt("all-day",";VALUE=DATE:20261112",";VALUE=DATE:20261113"));
    expect(parseICS(ics)).toMatchObject([
      {sourceUid:"course-1",title:"Course, Lab",day:"2026-11-11",startMinute:540,durationMinutes:60},
      {sourceUid:"all-day",day:"2026-11-12",startMinute:0,durationMinutes:1440},
    ]);
    const folded=wrap(sameDay.replace("Course\\, Lab","Course\\, \r\n Lab"));
    expect(parseICS(folded)[0].title).toBe("Course, Lab");
  });
  it("exports a portable floating-time ICS and imports the exact same slots",()=>{
    const first:FixedEvent={
      id:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",sourceUid:null,seriesId:null,
      title:"课程;Physics, Week 1",day:"2026-11-11",startMinute:540,durationMinutes:60,
      source:"manual",createdAt:"2026-11-10T00:00:00Z",
    };
    const midnight:FixedEvent={...first,id:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      title:"Late lab",startMinute:1410,durationMinutes:30};
    const allDay:FixedEvent={...first,id:"cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      title:"Field trip",startMinute:0,durationMinutes:1440};
    const result=exportICS([first,midnight,allDay]);
    expect(result).toContain("\r\n");
    expect(parseICS(result)).toMatchObject([
      {title:first.title,day:first.day,startMinute:540,durationMinutes:60},
      {title:"Late lab",day:first.day,startMinute:1410,durationMinutes:30},
      {title:"Field trip",day:first.day,startMinute:0,durationMinutes:1440},
    ]);
  });
  it("keeps location and plain-text notes in each split or recurring slot, and exports them only by choice",()=>{
    const ics=wrap(evt("lab",":20261111T233000",":20261112T003000",
      'LOCATION:教室\\, 东楼\\; A\r\nDESCRIPTION;ALTREP="https://example.invalid/details":第一行\\n 第二行\r\n'+
      "X-ALT-DESC;FMTTYPE=text/html:<p>Ignored</p>\r\nRRULE:FREQ=WEEKLY;COUNT=2\r\n"));
    const details={location:"教室, 东楼; A",notes:"第一行\n 第二行"};
    const slots=parseICS(ics);
    expect(slots.map(row=>row.details)).toEqual([details,details,details,details]);
    const notes="多行\\；".repeat(40)+"\n末尾";
    const event:FixedEvent={...slots[0],id:"test",source:"ics",seriesId:null,createdAt:"2026-11-01T00:00:00Z",
      details:{...details,notes},reminderMinutes:[15]};
    expect(exportICS([event])).not.toMatch(/LOCATION|DESCRIPTION|VALARM/);
    const exported=exportICS([event],true);
    expect(exported).toContain("LOCATION:");
    expect(exported).not.toMatch(/VALARM|ALTREP|X-ALT-DESC/);
    expect(parseICS(exported)[0].details).toEqual(event.details);
    expect(()=>parseICS(wrap(evt("x",":20261111T090000",":20261111T100000",
      "LOCATION:A\r\nLOCATION;LANGUAGE=zh:B\r\n")))).toThrow("Duplicate ICS property LOCATION");
    expect(()=>parseICS(wrap(evt("x",":20261111T090000",":20261111T100000",
      "DESCRIPTION:"+"x".repeat(2001)+"\r\n")))).toThrow("notes");
  });
  it("rejects unsupported recurrence and time zones, oversized spans and duplicate UIDs without partial import",()=>{
    expect(()=>parseICS(wrap(evt("1",";TZID=Mars/Olympus:20261111T090000",
      ";TZID=Mars/Olympus:20261111T100000")))).toThrow("IANA");
    expect(()=>parseICS(wrap(evt("1",":20261111T090000",":20261111T100000",
      "RRULE:FREQ=WEEKLY\r\n")))).toThrow("COUNT");
    expect(()=>parseICS(wrap(sameDay+sameDay))).toThrow("Duplicate ICS UID");
    expect(()=>parseICS(wrap(evt("1",":20261111T090000",":20261112T100000"))))
      .toThrow("24 hours");
    expect(()=>parseICS(wrap("BEGIN:VTODO\r\nEND:VTODO\r\n"))).toThrow("component");
    expect(()=>parseICS(wrap(sameDay.replace("DTSTART:","DTSTART;VALUE=DATE:")))).toThrow();
  });

  it("projects a timed overnight event and all-day spans into grouped day-local slices",()=>{
    const events=parseICS(wrap(
      evt("overnight",":20261231T233000",":20270101T003000")+
      evt("retreat",";VALUE=DATE:20261127",";VALUE=DATE:20261130")));
    expect(events).toMatchObject([
      {day:"2026-12-31",startMinute:1410,durationMinutes:30,seriesKey:"overnight"},
      {day:"2027-01-01",startMinute:0,durationMinutes:30,seriesKey:"overnight"},
      {day:"2026-11-27",startMinute:0,durationMinutes:1440,seriesKey:"retreat"},
      {day:"2026-11-28",startMinute:0,durationMinutes:1440,seriesKey:"retreat"},
      {day:"2026-11-29",startMinute:0,durationMinutes:1440,seriesKey:"retreat"},
    ]);
    expect(new Set(events.map(item=>item.sourceUid)).size).toBe(5);
    expect(parseICS(wrap(evt("midnight",":20261231T233000",":20270101T000000"))))
      .toMatchObject([{day:"2026-12-31",startMinute:1410,durationMinutes:30}]);
  });
  it("preserves recurring groups, exceptions, and stable IDs for overnight events",()=>{
    const body=evt("late",":20261109T233000",":20261110T003000",
      "RRULE:FREQ=WEEKLY;COUNT=3\r\nEXDATE:20261116T233000\r\n");
    const events=parseICS(wrap(body));
    expect(events.map(item=>item.day)).toEqual(["2026-11-09","2026-11-10","2026-11-23","2026-11-24"]);
    expect(events.every(item=>item.seriesKey==="late")).toBe(true);
    expect(events[0].sourceUid).toBe("late#20261109");
    expect(events[2].sourceUid).toBe("late#20261123");
    expect(parseICS(wrap(body))).toEqual(events);
  });
  it("rejects overnight slivers, all-day overflow and oversized projection without partial preview",()=>{
    expect(()=>parseICS(wrap(sameDay+evt("sliver",":20261109T235500",":20261110T003000"))))
      .toThrow("Each day");
    expect(()=>parseICS(wrap(sameDay+evt("long",";VALUE=DATE:20261101",";VALUE=DATE:20261116"))))
      .toThrow("14 days");
    expect(()=>parseICS(wrap(evt("lots",";VALUE=DATE:20261109",";VALUE=DATE:20261123",
      "RRULE:FREQ=WEEKLY;COUNT=18\r\n")))).toThrow("maximum 250 day slots");
  });
  it("expands a finite weekly multi-day recurrence with deterministic series keys",()=>{
    const result=parseICS(wrap(evt("weekly",":20261109T090000",":20261109T100000",
      "RRULE:FREQ=WEEKLY;COUNT=4;BYDAY=MO,WE\r\n")));
    expect(result.map(x=>x.sourceUid)).toEqual([
      "weekly#20261109","weekly#20261111","weekly#20261116","weekly#20261118",
    ]);
    expect(result.map(x=>x.seriesKey)).toEqual(Array(4).fill("weekly"));
    expect(result.every(x=>x.durationMinutes===60)).toBe(true);
    const biweekly=parseICS(wrap(evt("bi",":20261109T090000",":20261109T100000",
      "RRULE:FREQ=WEEKLY;COUNT=3;INTERVAL=2\r\n")));
    expect(biweekly.map(x=>x.day)).toEqual(["2026-11-09","2026-11-23","2026-12-07"]);
  });
  it("subtracts repeated and comma-separated exceptions after COUNT without renumbering",()=>{
    const result=parseICS(wrap(evt("holidays",":20261109T090000",":20261109T100000",
      "RRULE:FREQ=WEEKLY;COUNT=6;BYDAY=MO,WE\r\n"+
      "EXDATE:20261109T090000,20261116T090000\r\n"+
      "EXDATE:20261123T090000\r\n")));
    expect(result.map(x=>x.sourceUid)).toEqual([
      "holidays#20261111","holidays#20261118","holidays#20261125",
    ]);
    expect(result.every(x=>x.seriesKey==="holidays")).toBe(true);
  });
  it("uses the source TZID before conversion, and accepts matching UTC and DATE exclusions",()=>{
    const result=parseICS(wrap(
      evt("west",";TZID=America/Los_Angeles:20260302T230000",
        ";TZID=America/Los_Angeles:20260303T000000",
        "RRULE:FREQ=WEEKLY;COUNT=3\r\nEXDATE;TZID=America/Los_Angeles:20260309T230000\r\n")+
      evt("utc",":20261109T090000Z",":20261109T100000Z",
        "RRULE:FREQ=WEEKLY;COUNT=2\r\nEXDATE:20261116T090000Z\r\n")+
      evt("date",";VALUE=DATE:20261109",";VALUE=DATE:20261110",
        "RRULE:FREQ=WEEKLY;COUNT=2\r\nEXDATE;VALUE=DATE:20261109\r\n")));
    expect(result.map(x=>x.sourceUid)).toEqual([
      "west#20260302","west#20260316","utc#20261109","date#20261116",
    ]);
  });
  it("rejects mismatched, non-occurring and non-recurring EXDATE without partial results",()=>{
    const weekly="RRULE:FREQ=WEEKLY;COUNT=2\r\n";
    for(const [extra,error] of [
      [weekly+"EXDATE:20261116T090000Z\r\n","clock time"],
      [weekly+"EXDATE;VALUE=DATE:20261116\r\n","time basis"],
      [weekly+"EXDATE:20261123T090000\r\n","does not match"],
      ["EXDATE:20261109T090000\r\n","requires"],
    ]){
      expect(()=>parseICS(wrap(sameDay+evt("bad",":20261109T090000",
        ":20261109T100000",extra)))).toThrow(error);
    }
  });
  it("does not add replacement events when every occurrence is excluded",()=>{
    const excluded=evt("empty",":20261109T090000",":20261109T100000",
      "RRULE:FREQ=WEEKLY;COUNT=1\r\nEXDATE:20261109T090000\r\n");
    expect(parseICS(wrap(excluded+sameDay)).map(x=>x.sourceUid)).toEqual(["course-1"]);
    expect(()=>parseICS(wrap(excluded+excluded+sameDay))).toThrow("Duplicate ICS UID");
    expect(()=>parseICS(wrap(excluded))).toThrow("No valid ICS events");
  });
  it("includes exact floating UNTIL and applies EXDATE without extending the series",()=>{
    const rule="RRULE:FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20261118T090000\r\n";
    const series=evt("floating",":20261109T090000",":20261109T100000",
      rule+"EXDATE:20261111T090000\r\n");
    expect(parseICS(wrap(series)).map(x=>x.sourceUid)).toEqual([
      "floating#20261109","floating#20261116","floating#20261118",
    ]);
    expect(parseICS(wrap(series.replace("20261118T090000","20261118T085959")))
      .map(x=>x.sourceUid)).toEqual(["floating#20261109","floating#20261116"]);
  });
  it("supports DATE UNTIL for all-day and UTC UNTIL for exact UTC recurrence",()=>{
    const result=parseICS(wrap(evt("day",";VALUE=DATE:20261109",";VALUE=DATE:20261110",
      "RRULE:FREQ=WEEKLY;INTERVAL=2;UNTIL=20261207\r\n")+
      evt("utc",":20261109T090000Z",":20261109T100000Z",
      "RRULE:FREQ=WEEKLY;UNTIL=20261116T090000Z\r\n")));
    expect(result.map(x=>x.sourceUid)).toEqual([
      "day#20261109","day#20261123","day#20261207","utc#20261109","utc#20261116",
    ]);
  });
  it("uses UTC cutoff instants for a TZID with DST and a different UTC date",()=>{
    const series=evt("west",";TZID=America/Los_Angeles:20260302T220000",
      ";TZID=America/Los_Angeles:20260302T230000",
      "RRULE:FREQ=WEEKLY;UNTIL=20260310T050000Z\r\n");
    expect(parseICS(wrap(series)).map(x=>x.sourceUid)).toEqual([
      "west#20260302","west#20260309",
    ]);
    expect(parseICS(wrap(series.replace("20260310T050000Z","20260310T045959Z")))
      .map(x=>x.sourceUid)).toEqual(["west#20260302"]);
  });
  it("rejects mixed bounds, unsupported limits and exclusions beyond UNTIL",()=>{
    for(const [extra,error] of [
      ["COUNT=3;UNTIL=20261130T090000","exactly one"],
      ["UNTIL=20261102T090000","earlier"],
      ["UNTIL=20301109T090000","two-year"],
      ["UNTIL=20261116T090000\r\nEXDATE:20261123T090000","does not match"],
      ["UNTIL=20261130T096000","UNTIL"],
    ])expect(()=>parseICS(wrap(evt("bad",":20261109T090000",":20261109T100000",
      "RRULE:FREQ=WEEKLY;"+extra+"\r\n")))).toThrow(error);
    expect(()=>parseICS(wrap(evt("wide",":20261109T090000",":20261109T100000",
      "RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA,SU;UNTIL=20271109T090000\r\n"))))
      .toThrow("maximum 250");
  });
  it("deduplicates makeup dates and applies EXDATE after combining them with a weekly rule",()=>{
    const series=evt("makeup",":20261109T090000",":20261109T100000",
      "RRULE:FREQ=WEEKLY;COUNT=2\r\n"+
      "RDATE:20261116T090000,20261120T090000\r\n"+
      "RDATE:20261113T090000,20261120T090000\r\n"+
      "EXDATE:20261113T090000\r\n");
    const result=parseICS(wrap(series));
    expect(result.map(x=>x.sourceUid)).toEqual(["makeup#20261109","makeup#20261116","makeup#20261120"]);
    expect(result.every(x=>x.seriesKey==="makeup"&&x.durationMinutes===60)).toBe(true);
  });
  it("accepts same-type DATE and TZID makeup dates, even after UNTIL",()=>{
    const result=parseICS(wrap(
      evt("all",";VALUE=DATE:20261109",";VALUE=DATE:20261110",
        "RRULE:FREQ=WEEKLY;UNTIL=20261109\r\nRDATE;VALUE=DATE:20261114\r\n")+
      evt("remote",";TZID=Asia/Shanghai:20261109T120000",";TZID=Asia/Shanghai:20261109T130000",
        "RRULE:FREQ=WEEKLY;COUNT=1\r\nRDATE;TZID=Asia/Shanghai:20261111T120000\r\n")));
    expect(result.map(x=>x.sourceUid)).toEqual([
      "all#20261109","all#20261114","remote#20261109","remote#20261111",
    ]);
    expect(result[1].durationMinutes).toBe(1440);
  });
  it("strictly rejects makeup dates without a compatible bounded series",()=>{
    for(const [additional,error] of [
      ["RDATE:20261113T090000Z","clock time"],
      ["RDATE:20261113T093000","clock time"],
      ["RDATE;VALUE=PERIOD:20261113T090000/20261113T100000","time basis"],
      ["RDATE:20261108T090000","two-year"],
      ["RDATE:20301113T090000","two-year"],
    ])expect(()=>parseICS(wrap(evt("extra",":20261109T090000",":20261109T100000",
      "RRULE:FREQ=WEEKLY;COUNT=1\r\n"+additional+"\r\n")))).toThrow(error);
    expect(()=>parseICS(wrap(evt("bare",":20261109T090000",":20261109T100000",
      "RDATE:20261113T090000\r\n")))).toThrow("requires");
  });
  it("checks the cap on the union before applying exclusions",()=>{
    expect(()=>parseICS(wrap(evt("wide",":20261109T090000",":20261109T100000",
      "RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA,SU;COUNT=250\r\n"+
      "RDATE:20271109T090000\r\nEXDATE:20271109T090000\r\n")))).toThrow("maximum 250");
  });
  it("anchors INTERVAL recurrence to Monday weeks, even with a midweek DTSTART",()=>{
    const events=parseICS(wrap(evt("midweek",":20261111T090000",":20261111T100000",
      "RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=MO,WE\r\n")));
    expect(events.map(x=>x.day)).toEqual([
      "2026-11-11","2026-11-23","2026-11-25","2026-12-07",
    ]);
  });
  it("rejects timed events spanning an unrepresentable DST clock change",()=>{
    expect(()=>parseICS(wrap(evt("jump",
      ";TZID=America/Los_Angeles:20260308T013000",
      ";TZID=America/Los_Angeles:20260308T033000"))))
      .toThrow("transition");
  });
  it("converts real IANA TZID instants with DST-preserving weekly wall time",()=>{
    const series=parseICS(wrap(evt("pacific",
      ";TZID=America/Los_Angeles:20260302T090000",
      ";TZID=America/Los_Angeles:20260302T100000",
      "RRULE:FREQ=WEEKLY;COUNT=3;BYDAY=MO\r\n")));
    const stamps=["2026-03-02T17:00:00.000Z","2026-03-09T16:00:00.000Z",
      "2026-03-16T16:00:00.000Z"].map(utc=>new Date(utc));
    expect(series.map(x=>x.startMinute)).toEqual(
      stamps.map(date=>date.getHours()*60+date.getMinutes()));
    expect(series.map(x=>x.day)).toEqual(stamps.map(date=>
      [date.getFullYear(),String(date.getMonth()+1).padStart(2,"0"),
        String(date.getDate()).padStart(2,"0")].join("-")));
    expect(series.map(x=>x.durationMinutes)).toEqual([60,60,60]);
    expect(resolveIanaTime(2026,11,11,9,0,0,"Asia/Shanghai").toISOString())
      .toBe("2026-11-11T01:00:00.000Z");
  });
  it("rejects DST gaps, fold ambiguity, unbounded/unsupported recurrence and mismatched time bases",()=>{
    expect(()=>resolveIanaTime(2026,3,8,2,30,0,"America/Los_Angeles")).toThrow("daylight");
    expect(()=>resolveIanaTime(2026,11,1,1,30,0,"America/Los_Angeles")).toThrow("daylight");
    expect(()=>parseICS(wrap(evt("gap",";TZID=America/Los_Angeles:20260308T023000",
      ";TZID=America/Los_Angeles:20260308T033000")))).toThrow("daylight");
    expect(()=>parseICS(wrap(evt("bad",":20261109T090000",":20261109T100000",
      "RRULE:FREQ=MONTHLY;COUNT=3\r\n")))).toThrow("Unsupported");
    expect(()=>parseICS(wrap(evt("until",":20261109T090000",":20261109T100000",
      "RRULE:FREQ=WEEKLY;UNTIL=20270101T000000Z\r\n")))).toThrow("UNTIL");
    expect(()=>parseICS(wrap(evt("long",":20261109T090000",":20261109T100000",
      "RRULE:FREQ=WEEKLY;COUNT=250;INTERVAL=8\r\n")))).toThrow("two-year");
    expect(()=>parseICS(wrap(evt("mismatch",":20261109T090000Z",":20261109T100000")))
      ).toThrow("same time basis");
  });
  it("refuses invalid civil dates, DST impossible local times and oversized files",()=>{
    expect(()=>parseICS(wrap(evt("1",":20260230T090000",":20260230T100000")))).toThrow();
    expect(()=>parseICS("A".repeat(512*1024+1))).toThrow("512 KiB");
    expect(()=>parseICS(wrap(sameDay.replace("SUMMARY:Course","SUMMARY:\x00Course")))).toThrow();
  });
});


describe("bounded daily ICS recurrence",()=>{
  it("steps by source civil days, applies filters, then COUNT, additions and exclusions",()=>{
    const series=evt("daily",":20261109T090000",":20261109T100000",
      "RRULE:FREQ=DAILY;INTERVAL=2;BYDAY=MO,WE,FR;COUNT=3\r\n"+
      "RDATE:20261113T090000,20261114T090000\r\nEXDATE:20261111T090000\r\n");
    expect(parseICS(wrap(series))).toMatchObject([
      {sourceUid:"daily#20261109",seriesKey:"daily",day:"2026-11-09",startMinute:540},
      {sourceUid:"daily#20261113",seriesKey:"daily",day:"2026-11-13",startMinute:540},
      {sourceUid:"daily#20261114",seriesKey:"daily",day:"2026-11-14",startMinute:540},
    ]);
  });
  it("supports inclusive all-day bounds and local-clock changes after DST",()=>{
    const daylight=evt("west",";TZID=America/Los_Angeles:20260307T090000",
      ";TZID=America/Los_Angeles:20260307T100000","RRULE:FREQ=DAILY;UNTIL=20260309T160000Z\r\n");
    const events=parseICS(wrap(daylight));
    expect(events.map(e=>e.sourceUid)).toEqual(["west#20260307","west#20260308","west#20260309"]);
    expect(events.map(e=>e.startMinute)).toEqual(["2026-03-07T17:00:00Z","2026-03-08T16:00:00Z",
      "2026-03-09T16:00:00Z"].map(utc=>{const d=new Date(utc);return d.getHours()*60+d.getMinutes();}));
    expect(parseICS(wrap(daylight.replace("20260309T160000Z","20260309T155959Z")))).toHaveLength(2);
    const dates=evt("holiday",";VALUE=DATE:20261230",";VALUE=DATE:20261231","RRULE:FREQ=DAILY;UNTIL=20270101\r\n");
    expect(parseICS(wrap(dates)).map(e=>e.day)).toEqual(["2026-12-30","2026-12-31","2027-01-01"]);
  });
  it("rejects unbounded, over-long, malformed and unrepresentable daily rules without partial output",()=>{
    for(const [rule,reason] of [
      ["RRULE:FREQ=DAILY","exactly one"],["RRULE:FREQ=DAILY;COUNT=1E2","integers"],
      ["RRULE;X-ALIAS=1:FREQ=DAILY;COUNT=2","parameters"],
      ["RRULE:FREQ=DAILY;COUNT=250;INTERVAL=8","two-year"],
      ["RRULE:FREQ=DAILY;UNTIL=20271109T090000","maximum 250"],
      ["RRULE:FREQ=DAILY;COUNT=2;BYDAY=TU","BYDAY"],
    ])expect(()=>parseICS(wrap(sameDay+evt("bad",":20261109T090000",":20261109T100000",rule+"\r\n")))).toThrow(reason);
    expect(()=>parseICS(wrap(sameDay+evt("gap",";TZID=America/Los_Angeles:20260307T023000",
      ";TZID=America/Los_Angeles:20260307T033000","RRULE:FREQ=DAILY;COUNT=3\r\n")))).toThrow("daylight");
  });
});

describe("single-instance ICS exceptions",()=>{
  const master=evt("class",":20261109T090000",":20261109T100000",
    "RRULE:FREQ=DAILY;COUNT=3\r\nLOCATION:Room A\r\nDESCRIPTION:Original note\r\n");
  const part=(...rows:string[])=>["BEGIN:VEVENT","UID:class",...rows,"END:VEVENT",""].join("\r\n");
  const moved=part("RECURRENCE-ID:20261110T090000","DTSTART:20261115T120000","DTEND:20261115T130000",
    "LOCATION:Room B","DESCRIPTION:");
  const cancelled=part("RECURRENCE-ID:20261111T090000","STATUS:CANCELLED");

  it("applies same-UID changes regardless of order and keeps the original instance identity",()=>{
    const expected=[
      {sourceUid:"class#20261109",day:"2026-11-09",startMinute:540,title:"Course, Lab"},
      {sourceUid:"class#20261110",day:"2026-11-15",startMinute:720,durationMinutes:60,
        title:"Course, Lab",seriesKey:"class",icsReplacementOf:"class#20261110",
        details:{location:"Room B",notes:""}},
    ];
    expect(parseICS(wrap(moved+master+cancelled))).toMatchObject(expected);
    expect(parseICS(wrap(master+cancelled+moved))).toEqual(parseICS(wrap(moved+master+cancelled)));
  });

  it("matches all-day original dates and keeps a moved multi-day occurrence together",()=>{
    const allDay=evt("class",";VALUE=DATE:20261109",";VALUE=DATE:20261110",
      "RRULE:FREQ=WEEKLY;COUNT=2\r\n");
    const override=part("RECURRENCE-ID;VALUE=DATE:20261116","DTSTART;VALUE=DATE:20261117",
      "DTEND;VALUE=DATE:20261119","SUMMARY:Field visit");
    const rows=parseICS(wrap(override+allDay));
    expect(rows.slice(1)).toMatchObject([
      {sourceUid:"class#20261116",icsReplacementOf:"class#20261116",day:"2026-11-17",title:"Field visit"},
      {sourceUid:" 1class#20261116",icsReplacementOf:"class#20261116",day:"2026-11-18",title:"Field visit"},
    ]);
  });

  it("matches a zoned RDATE in the original source clock, not the device clock",()=>{
    const z=";TZID=Asia/Shanghai:";
    const recurring=evt("class",z+"20261109T010000",z+"20261109T020000",
      "RRULE:FREQ=WEEKLY;COUNT=1\r\nRDATE"+z+"20261111T010000\r\n");
    const adjusted=part("RECURRENCE-ID"+z+"20261111T010000","DTSTART"+z+"20261112T030000",
      "DTEND"+z+"20261112T043000");
    const rows=parseICS(wrap(recurring+adjusted));
    expect(rows[1]).toMatchObject({sourceUid:"class#20261111",durationMinutes:90});
    const expected=new Date("2026-11-11T19:00:00Z");
    expect(rows[1].startMinute).toBe(expected.getHours()*60+expected.getMinutes());
    expect(rows[1].day).toBe([expected.getFullYear(),String(expected.getMonth()+1).padStart(2,"0"),
      String(expected.getDate()).padStart(2,"0")].join("-"));
  });

  it.each([
    ["detached",moved],
    ["non-recurring",evt("class",":20261109T090000",":20261109T100000")+moved],
    ["duplicate",master+moved+moved],
    ["outside series",master+moved.replace("20261110T090000","20261112T090000")],
    ["wrong clock",master+moved.replace("20261110T090000","20261110T100000")],
    ["wrong basis",master+moved.replace("20261110T090000","20261110T090000Z")],
    ["range",master+moved.replace("RECURRENCE-ID:","RECURRENCE-ID;RANGE=THISANDFUTURE:")],
    ["recursing override",master+moved.replace("END:VEVENT","RRULE:FREQ=DAILY;COUNT=2\r\nEND:VEVENT")],
    ["excluded original",master.replace("END:VEVENT","EXDATE:20261110T090000\r\nEND:VEVENT")+moved],
    ["missing end",master+moved.replace("DTEND:20261115T130000\r\n","")],
    ["moved clock basis",master+moved.replace("DTSTART:20261115T120000","DTSTART:20261115T120000Z")],
  ])("rejects the entire preview for a %s amendment",(_label,body)=>{
    expect(()=>parseICS(wrap(sameDay+body))).toThrow(/RECURRENCE-ID|DTEND|time basis|recurrence exception/);
  });
});
