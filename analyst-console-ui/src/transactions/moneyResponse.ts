const DECIMAL_AMOUNT = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const CURRENCY_CODE = /^[A-Z]{3}$/;

export type MoneyResponse =
  | { amount: number | string; currency: string }
  | { amount: null; currency?: string };

export function isValidMoneyResponse(money: unknown): money is MoneyResponse | null | undefined {
  if (money === null || money === undefined) {
    return true;
  }
  if (!isRecord(money) || !Object.hasOwn(money, "amount")) {
    return false;
  }
  if (Object.keys(money).some((key) => key !== "amount" && key !== "currency")) {
    return false;
  }

  if (money.amount === null) {
    return !Object.hasOwn(money, "currency") || isCurrencyCode(money.currency);
  }
  if (typeof money.amount !== "number" && typeof money.amount !== "string") {
    return false;
  }
  if (typeof money.amount === "string" && !DECIMAL_AMOUNT.test(money.amount)) {
    return false;
  }
  if (!Number.isFinite(Number(money.amount))) {
    return false;
  }
  return Object.hasOwn(money, "currency") && isCurrencyCode(money.currency);
}

export function isCurrencyCode(value: unknown): value is string {
  return typeof value === "string" && CURRENCY_CODE.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
