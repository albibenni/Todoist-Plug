import { describe, expect, it } from "vite-plus/test";

import { parseDateShorthand } from "./DateShorthand";

describe("parseDateShorthand", () => {
  it("parses a trailing day shorthand and removes it from the submitted title", () => {
    expect(
      parseDateShorthand("Submit report 2d", new Date(2026, 9, 21)),
    ).toEqual({
      cleanTitle: "Submit report",
      dueDate: "2026-10-23",
      token: "2d",
    });
  });

  it.each(["tod", "today", "TOD", "ToDaY"])("parses %s as today", (token) => {
    expect(
      parseDateShorthand(`Review agenda ${token}`, new Date(2026, 9, 21)),
    ).toEqual({
      cleanTitle: "Review agenda",
      dueDate: "2026-10-21",
      token,
    });
  });

  it.each(["tom", "tomorrow", "TOM", "ToMoRrOw"])(
    "parses %s as tomorrow",
    (token) => {
      expect(
        parseDateShorthand(`Call supplier ${token}`, new Date(2026, 9, 21)),
      ).toEqual({
        cleanTitle: "Call supplier",
        dueDate: "2026-10-22",
        token,
      });
    },
  );

  it("supports weeks and clamps month additions to the target month's last day", () => {
    expect(
      parseDateShorthand("Plan sprint 2W", new Date(2026, 9, 21)),
    ).toMatchObject({ dueDate: "2026-11-04", token: "2W" });
    expect(
      parseDateShorthand("Pay invoice 1m", new Date(2027, 0, 31)),
    ).toMatchObject({ dueDate: "2027-02-28", token: "1m" });
    expect(
      parseDateShorthand("Pay invoice 1m", new Date(2028, 0, 31)),
    ).toMatchObject({ dueDate: "2028-02-29", token: "1m" });
  });

  it.each([
    "Draft phase2d",
    "Draft 2 d",
    "Draft 2.5w",
    "Draft 0d",
    "Draft -2d",
    "Draft 2w.",
    "Draft 999999999999999999999m",
  ])("leaves invalid syntax as ordinary title text: %s", (title) => {
    expect(parseDateShorthand(title, new Date(2026, 9, 21))).toBeNull();
  });

  it("recognizes only the final token and ignores trailing whitespace", () => {
    expect(parseDateShorthand("Plan 2d 3w   ", new Date(2026, 9, 21))).toEqual({
      cleanTitle: "Plan 2d",
      dueDate: "2026-11-11",
      token: "3w",
    });
  });
});
