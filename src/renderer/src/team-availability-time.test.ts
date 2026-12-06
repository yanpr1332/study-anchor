import {expect,it} from "vitest";
import {sharedAvailabilityWindow,sharedLocalInstant} from "./team-availability-time";

it("uses explicit wall time and a full weeks' local day range",()=>{
  const t=sharedLocalInstant("2026-12-07","11:00");
  expect(new Date(t).getHours()).toBe(11);
  const w=sharedAvailabilityWindow("2026-12-07","2026-12-13");
  expect(new Date(w.from).getDate()).toBe(7);
  expect(new Date(w.until).getDate()).toBe(14);
  expect(()=>sharedLocalInstant("2026-02-30","11:00")).toThrow();
});
it.skipIf(process.env.TZ!=="America/New_York")("rejects nonexistent and ambiguous DST wall times",()=>{
  expect(()=>sharedLocalInstant("2026-03-08","02:30")).toThrow();
  expect(()=>sharedLocalInstant("2026-11-01","01:30")).toThrow();
  expect(sharedLocalInstant("2026-11-01","03:30")).toBe("2026-11-01T08:30:00.000Z");
});
