import {describe,expect,it} from "vitest";
import {fixedRecurrenceDates,parseCreateFixedEvent,weeklyOccurrences} from "./fixed-calendar-model";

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
