/** RASSID Pro stores money in 1/100 of the unit; display decimals depend on the currency. */
const DECIMALS: Record<string, number> = { TND: 3, KWD: 3, XOF: 0 };

export function formatMoney(cents: number, currency: string): string {
  const decimals = DECIMALS[currency] ?? 2;
  const value = cents / 100;
  return `${value.toFixed(decimals)} ${currency}`;
}

/** Quantities are stored in 1/1000 of the base unit. */
export const qty = (milli: number): number => Math.round(milli) / 1000;
