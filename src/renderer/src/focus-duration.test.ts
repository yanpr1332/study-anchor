import { describe, expect, it } from "vitest";
import { focusBudgetLeft, focusSegmentDeadline, parseFocusMinutes } from "./focus-duration";

describe("custom focus time", () => {
  it("supports every whole minute from 1 to 180", () => {
    for (const value of [1, 2, 15, 25, 50, 90, 180]) {
      expect(parseFocusMinutes(String(value))).toBe(value);
    }
  });
  it("rejects invalid or fractional durations before the timer starts", () => {
    for (const value of ["", "0", "-1", "181", "999", "1.5", "2e2", "1x", " 25 ", "0025"]) {
      expect(parseFocusMinutes(value)).toBeNull();
    }
  });
});

describe("focus timer pause and resume budget", () => {
  it("excludes paused time without giving rounding credit on repeated resumes", () => {
    let remaining=60_000;
    let deadline=focusSegmentDeadline(1_000,remaining);
    remaining=focusBudgetLeft(deadline,1_725,remaining);
    expect(remaining).toBe(59_275);
    deadline=focusSegmentDeadline(100_000,remaining);
    remaining=focusBudgetLeft(deadline,100_725,remaining);
    expect(remaining).toBe(58_550);
    expect(60-Math.ceil(remaining/1000)).toBe(1);
  });
  it("does not add time from a rounded-up native lease", () => {
    const deadline=focusSegmentDeadline(100_012,58_550,159_000,59);
    expect(deadline).toBe(158_550);
    expect(focusBudgetLeft(deadline,104_550,58_550)).toBe(54_000);
    expect(focusBudgetLeft(deadline,159_000,58_550)).toBe(0);
  });
  it("bounds an inconsistent wall clock to the current segment", () => {
    expect(focusBudgetLeft(50_000,5_000,12_432)).toBe(12_432);
    expect(focusBudgetLeft(50_000,75_000,12_432)).toBe(0);
  });
});
