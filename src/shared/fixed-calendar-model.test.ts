import {describe,expect,it} from "vitest";
import {fixedRecurrenceDates,parseCreateFixedEvent,parseEditFixedEvent,weeklyOccurrences} from "./fixed-calendar-model";

const base={title:"课",day:"2026-12-23",startMinute:540,durationMinutes:60,weeks:6};
const recurrence={firstWeek:4,pattern:"odd",skipDates:["2027-01-13"]} as const;
describe("fixed term recurrence",()=>{
  it("uses explicit academic weeks and preserves weekday over New Year",()=>{
    expect(fixedRecurrenceDates(base.day,base.weeks,4,"odd")).toEqual([
      {day:"2026-12-30",week:5},{day:"2027-01-13",week:7},{day:"2027-01-27",week:9},
    ]);
    const parsed=parseCreateFixedEvent({...base,recurrence});
    expect(weeklyOccurrences(parsed).map(x=>x.day)).toEqual(["2026-12-30","2027-01-27"]);
    expect(fixedRecurrenceDates(base.day,base.weeks,4,"even").map(x=>x.week)).toEqual([4,6,8]);
    expect(fixedRecurrenceDates("2028-02-22",3,1,"weekly").map(x=>x.day))
      .toEqual(["2028-02-22","2028-02-29","2028-03-07"]);
  });
  it("bounds academic weeks and preserves the legacy 1–16-week API",()=>{
    expect(weeklyOccurrences(parseCreateFixedEvent({...base,weeks:16}))).toHaveLength(16);
    expect(()=>parseCreateFixedEvent({...base,weeks:17})).toThrow();
    expect(weeklyOccurrences(parseCreateFixedEvent({...base,weeks:27,
      recurrence:{firstWeek:1,pattern:"weekly",skipDates:[]}}))).toHaveLength(27);
    expect(()=>parseCreateFixedEvent({...base,recurrence:{...recurrence,firstWeek:23,skipDates:[]}})).toThrow();
    expect(()=>fixedRecurrenceDates("9999-12-31",2)).toThrow();
  });
  it("does not accept dates from other parity, duplicates, empty series or forged fields",()=>{
    for(const bad of [
      {...recurrence,pattern:"monthly"},
      {...recurrence,firstWeek:0},
      {...recurrence,firstWeek:1.5},
      {...recurrence,skipDates:["2026-12-23"]},
      {...recurrence,skipDates:["2027-01-13","2027-01-13"]},
      {...recurrence,skipDates:["2026-12-30","2027-01-13","2027-01-27"]},
      {...recurrence,skipDates:"2027-01-13"},
      {...recurrence,source:"canvas"},
      null,
    ])expect(()=>parseCreateFixedEvent({...base,recurrence:bad})).toThrow();
    expect(()=>parseCreateFixedEvent({...base,weeks:1,recurrence:{...recurrence,skipDates:[]}}))
      .toThrow("no occurrences");
  });
});

it("trims local metadata, normalizes newlines, and rejects excess length or controls",()=>{
  const details={location:"  Library  ",notes:"Reading\r\nnotes"};
  expect(parseCreateFixedEvent({...base,recurrence,details}).details).toEqual({location:"Library",notes:"Reading\nnotes"});
  const input={id:"f716a20e-0425-4aad-954d-c12a5d2c8c55",title:base.title,day:base.day,
    startMinute:base.startMinute,durationMinutes:base.durationMinutes};
  expect(parseEditFixedEvent({...input,details:{location:"",notes:""}}).details).toEqual({location:"",notes:""});
  for(const bad of [
    {location:"x".repeat(161),notes:""}, {location:"A\nB",notes:""},
    {location:"A",notes:"x".repeat(2001)}, {location:"",notes:"A\u0000B"},
    {location:"Only location"}, {location:"",notes:"",send:true}, null,
  ]){
    expect(()=>parseCreateFixedEvent({...base,details:bad})).toThrow();
    expect(()=>parseEditFixedEvent({...input,details:bad})).toThrow();
  }
});
