import {
  isLapsedWriteBlocked,
  isSpaceMarvelPlanMapEnabled,
  parseSpaceMarvelPlanMap,
} from "@/lib/spacemarvel/plan";
import { describe, expect, it } from "vitest";

describe("parseSpaceMarvelPlanMap", () => {
  it("parses comma-separated plan pairs", () => {
    expect(
      parseSpaceMarvelPlanMap(
        "starter=business, growth=advanced,Business=enterprise",
      ),
    ).toEqual({
      starter: "business",
      growth: "advanced",
      business: "enterprise",
    });
  });

  it("ignores malformed entries", () => {
    expect(parseSpaceMarvelPlanMap("starter,business=,=x, a = b ")).toEqual({
      a: "b",
    });
  });

  it("returns an empty map for unset values", () => {
    expect(parseSpaceMarvelPlanMap(undefined)).toEqual({});
    expect(parseSpaceMarvelPlanMap("")).toEqual({});
  });
});

describe("isSpaceMarvelPlanMapEnabled", () => {
  it("is off by default and on when a mapping exists", () => {
    expect(isSpaceMarvelPlanMapEnabled(undefined)).toBe(false);
    expect(isSpaceMarvelPlanMapEnabled("")).toBe(false);
    expect(isSpaceMarvelPlanMapEnabled("starter=business")).toBe(true);
  });
});

describe("isLapsedWriteBlocked", () => {
  const base = {
    lapsed: true,
    method: "POST",
    pathname: "/api/links",
    planMapEnabled: true,
  };

  it("blocks writes on a lapsed workspace", () => {
    expect(isLapsedWriteBlocked(base)).toBe(true);
  });

  it("allows reads", () => {
    expect(isLapsedWriteBlocked({ ...base, method: "GET" })).toBe(false);
    expect(isLapsedWriteBlocked({ ...base, method: "HEAD" })).toBe(false);
  });

  it("does nothing when the workspace is not lapsed or mapping is off", () => {
    expect(isLapsedWriteBlocked({ ...base, lapsed: false })).toBe(false);
    expect(isLapsedWriteBlocked({ ...base, planMapEnabled: false })).toBe(
      false,
    );
  });

  it("keeps the SpaceMarvel billing routes reachable", () => {
    expect(
      isLapsedWriteBlocked({
        ...base,
        pathname: "/api/spacemarvel/billing/checkout",
      }),
    ).toBe(false);
  });
});
