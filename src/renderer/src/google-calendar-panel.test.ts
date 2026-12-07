import {describe,expect,it} from "vitest";
import {googleEventsOnDay} from "./GoogleCalendarPanel";
import type {GoogleCalendarEvent} from "../../shared/google-calendar-model";

describe("Google read-only calendar day view",()=>{
  const allDay:GoogleCalendarEvent={id:"a",title:"All-day",allDay:true,start:"2026-12-02",end:"2026-12-04"};
  const start=new Date(2026,11,2,23,30),end=new Date(2026,11,3,0,0);
  const timed:GoogleCalendarEvent={id:"b",title:"Cross-midnight",allDay:false,start:start.toISOString(),end:end.toISOString()};
  it("treats the all-day end date as exclusive without applying the machine's timezone",()=>{
    expect(googleEventsOnDay([allDay],"2026-12-02")).toEqual([allDay]);
    expect(googleEventsOnDay([allDay],"2026-12-03")).toEqual([allDay]);
    expect(googleEventsOnDay([allDay],"2026-12-04")).toEqual([]);
  });
  it("uses local day boundaries and does not show an event on a date when it ends at midnight",()=>{
    expect(googleEventsOnDay([timed],"2026-12-02")).toEqual([timed]);
    expect(googleEventsOnDay([timed],"2026-12-03")).toEqual([]);
    expect(googleEventsOnDay([{...timed,end:new Date(end.getTime()+60_000).toISOString()}],"2026-12-03")).toHaveLength(1);
  });
});
