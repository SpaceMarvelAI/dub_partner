import { describe, expect, test } from "vitest";
import {
  formatAsPaid,
  PaidIn,
  withPaidIn,
} from "../../lib/commissions/paid-in";

describe("paid-in currency", () => {
  test("shows the rupee sale and commission for a rupee payment", () => {
    const meta = withPaidIn(null, { currency: "inr", amount: 967207 }, 10396);
    const paidIn = meta?.paidIn as PaidIn;

    expect(formatAsPaid(10396, paidIn)).toBe("₹9,672.07");
    expect(formatAsPaid(2079, paidIn)).toBe("₹1,934.23");
  });

  test("stays in dollars for USD sales and ignores a caller's paidIn", () => {
    const meta = withPaidIn(
      { paidIn: { currency: "INR", rate: 99 }, plan: "pro" },
      { currency: "usd", amount: 10000 },
      10000,
    );

    expect(meta).toEqual({ plan: "pro" });
    expect(formatAsPaid(10000)).toBe("$100.00");
  });
});
