import { isValidMoneyResponse } from "../transactions/moneyResponse.js";
import { isValidScoredTransactionTimestamp } from "../transactions/scoredTransactionTimestamp.js";

export function formatDateTime(value: unknown): string {
  if (!value) {
    return "Not available";
  }

  try {
    if (!(value instanceof Date) && typeof value !== "string" && typeof value !== "number") {
      return "Not available";
    }
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(date.getTime()) || !hasPossibleIsoCalendarDate(value)) {
      return "Not available";
    }

    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short"
    }).format(date);
  } catch {
    return "Not available";
  }
}

function hasPossibleIsoCalendarDate(value: unknown): boolean {
  if (typeof value !== "string") {
    return true;
  }
  if (/^\d{4}-\d{2}-\d{2}T/.test(value) && !isValidScoredTransactionTimestamp(value)) {
    return false;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T|$)/.exec(value);
  if (!match) {
    return true;
  }

  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const maximumDay = daysInMonth[month - 1];
  return maximumDay !== undefined && month >= 1 && month <= 12 && day >= 1 && day <= maximumDay;
}

export function formatScore(value: unknown): string {
  if (value === null || value === undefined) {
    return "N/A";
  }

  const scoreText = typeof value === "string" ? value.trim() : null;
  const score = typeof value === "number"
    ? value
    : scoreText && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(scoreText)
      ? Number(scoreText)
      : Number.NaN;
  return Number.isFinite(score) ? score.toFixed(2) : "Not available";
}

export function formatAmount(money: unknown): string {
  if (money === null || money === undefined) {
    return "Not supplied";
  }
  if (!isValidMoneyResponse(money)) {
    return "Not available";
  }
  if (money.amount === null) {
    return "Not supplied";
  }

  try {
    const formatter = new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: money.currency
    });
    return formatter.format(money.amount as unknown as number);
  } catch {
    return "Not available";
  }
}
