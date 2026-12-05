import { describe, expect, it } from "vitest";
import { formatCanvasDeadline, formatCalendarSelection, formatDueDate, localDateKey, monthCells } from "./calendar";

describe("local calendar", () => {
  it("formats local civil dates without UTC day shifts", () => {
    expect(localDateKey(new Date(2026, 10, 9, 12))).toBe("2026-11-09");
    expect(formatDueDate("2026-11-25")).toBe("2026年11月25日");
  });

  it("labels the selected day independently of the current day", () => {
    expect(formatCalendarSelection("2026-11-25")).toBe("2026年11月25日 · 星期三");
    expect(formatCalendarSelection("2027-01-01")).toBe("2027年1月1日 · 星期五");
    expect(() => formatCalendarSelection("2026-02-30")).toThrow("Invalid");
  });

  it("produces a six-week calendar starting on Monday", () => {
    const dates = monthCells(2026, 10);
    expect(dates).toHaveLength(42);
    expect(dates[0].key).toBe("2026-10-26");
    expect(dates.some((date) => date.key === "2026-11-25" && date.currentMonth)).toBe(true);
  });
});

it("formats an official Canvas instant in device-local time without guessing a missing time",()=>{
  const iso=new Date(2026,10,25,20,5).toISOString();
  expect(formatCanvasDeadline(iso)).toBe("Canvas 截止（上次同步）· 2026-11-25 20:05（本机时间）");
  expect(formatCanvasDeadline(new Date(2026,10,25,23,59,59).toISOString())).toContain("23:59:59");
  expect(formatCanvasDeadline(undefined)).toBeNull();
  expect(formatCanvasDeadline("not a timestamp")).toBeNull();
});
