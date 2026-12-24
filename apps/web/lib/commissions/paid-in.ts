import { currencyFormatter } from "@dub/utils";

// The currency a buyer actually paid in, kept on the commission's metadata.
// Commissions are still calculated and paid out in USD; this is for display.
export type PaidIn = { currency: string; rate: number };

export const withPaidIn = (
  metadata: Record<string, unknown> | null | undefined,
  paid: { currency: string; amount: number },
  usdAmount: number,
) => {
  // never trust a `paidIn` sent by the caller
  const { paidIn: _, ...rest } = metadata ?? {};
  const currency = paid.currency.toUpperCase();

  // rate is unknown if nothing was converted (USD sale, or no FX rate)
  if (currency === "USD" || paid.amount === usdAmount || usdAmount <= 0) {
    return Object.keys(rest).length ? rest : undefined;
  }

  return { ...rest, paidIn: { currency, rate: paid.amount / usdAmount } };
};

export const formatAsPaid = (usdCents: number, paidIn?: PaidIn | null) =>
  paidIn
    ? currencyFormatter(Math.round(usdCents * paidIn.rate), {
        currency: paidIn.currency,
      })
    : currencyFormatter(usdCents);
