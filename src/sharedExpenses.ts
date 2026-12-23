export type SharedCurrency = "RON" | "EUR";

export type Pocket = {
  id: string;
  name: string;
  ownerId: string;
  memberIds: string[];
  memberNames: Record<string, string>;
  archived: boolean;
};

export type SharedExpense = {
  id: string;
  pocketId: string;
  amountMinor: number;
  currency: SharedCurrency;
  category: string;
  description: string;
  date: string;
  payerId: string;
  participantIds: string[];
  createdBy: string;
};

export const sharedCategories = [
  "Food", "Transport", "Shopping", "Housing",
  "Entertainment", "Healthcare", "Education", "Other",
];

export function toMinor(text: string): number | null {
  const match = text.trim().match(/^(\d+)(?:[.,](\d{1,2}))?$/);
  if (!match) return null;
  const value = Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0"));
  return Number.isSafeInteger(value) && value > 0 && value <= 1000000000
    ? value : null;
}

export function shareMinor(row: Pick<SharedExpense, "amountMinor" | "participantIds">, uid: string) {
  const index = row.participantIds.indexOf(uid);
  const count = row.participantIds.length;
  if (index < 0 || count === 0) return 0;
  return Math.floor(row.amountMinor / count) + (index < row.amountMinor % count ? 1 : 0);
}

export function moneyMinor(amountMinor: number, currency: SharedCurrency) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency })
    .format(amountMinor / 100);
}

export function sharedToday() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}-${String(now.getDate()).padStart(2,"0")}`;
}

export function validSharedDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
}

export function readSharedRow(id: string, pocketId: string, item: Record<string, unknown>): SharedExpense | null {
  const amount = item.amountMinor;
  const ids = item.participantIds;
  if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount <= 0 ||
      amount > 1000000000 || !Array.isArray(ids) || !ids.length || ids.length > 20 ||
      ids.some(x => typeof x !== "string") || new Set(ids).size !== ids.length ||
      amount < ids.length || (item.currency !== "RON" && item.currency !== "EUR") ||
      typeof item.category !== "string" || !sharedCategories.includes(item.category) ||
      typeof item.description !== "string" || typeof item.date !== "string" ||
      !validSharedDate(item.date) || typeof item.payerId !== "string" ||
      typeof item.createdBy !== "string") return null;
  return { id, pocketId, amountMinor: amount, currency: item.currency,
    category: item.category, description: item.description, date: item.date,
    payerId: item.payerId, participantIds: ids as string[], createdBy: item.createdBy };
}
