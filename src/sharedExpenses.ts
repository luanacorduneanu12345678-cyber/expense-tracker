import type { Timestamp } from "firebase/firestore";

export type SharedCurrency = "RON" | "EUR";

export type Pocket = {
  id: string;
  name: string;
  ownerId: string;
  memberIds: string[];
  memberNames: Record<string, string>;
  archived: boolean;
  deleting?: boolean;
  settlementMode?: "net" | "expense";
  memberLeftAt?: Record<string, Timestamp>;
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
  splitMode?: SplitMode;
  splitValues?: number[];
  settlementLocked?: boolean;
};

export type SplitMode = "Equal" | "Custom" | "Percentage";

export type Settlement = {
  id: string;
  pocketId: string;
  amountMinor: number;
  currency: SharedCurrency;
  fromId: string;
  toId: string;
  date: string;
  status: "pending" | "confirmed" | "rejected" | "cancelled";
  expenseId?: string;
};

export function activeMembers(pocket: Pocket) {
  return pocket.memberIds.filter(id => !pocket.memberLeftAt?.[id]);
}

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

export function validSplit(amount: number, ids: string[], mode: SplitMode, values: number[]) {
  if (!ids.length || amount < ids.length || new Set(ids).size !== ids.length) return false;
  if (mode === "Equal") return values.length === 0;
  if (mode !== "Custom" && mode !== "Percentage") return false;
  return values.length === ids.length && values.every(v => Number.isSafeInteger(v) && v > 0) &&
    values.reduce((a,b) => a+b, 0) === (mode === "Custom" ? amount : 10000);
}

export function shareMinor(row: Pick<SharedExpense, "amountMinor" | "participantIds" | "splitMode" | "splitValues">, uid: string) {
  const index = row.participantIds.indexOf(uid);
  const count = row.participantIds.length;
  if (index < 0 || count === 0) return 0;
  const mode = row.splitMode || "Equal";
  const values = row.splitValues || [];
  if (!validSplit(row.amountMinor,row.participantIds,mode,values)) return 0;
  if (mode === "Custom") return values[index];
  if (mode === "Percentage") {
    const products = values.map(value => row.amountMinor * value);
    const base = products.map(value => Math.floor(value/10000));
    const remainder = row.amountMinor - base.reduce((a,b)=>a+b,0);
    const priority = products.map((value,i)=>({i,rest:value%10000}))
      .sort((a,b)=>b.rest-a.rest || a.i-b.i).slice(0,remainder);
    return base[index] + (priority.some(value=>value.i===index) ? 1 : 0);
  }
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
  const mode = (item.splitMode ?? "Equal") as SplitMode;
  const values = Array.isArray(item.splitValues) ? item.splitValues as number[] : [];
  if (!validSplit(amount,ids as string[],mode,values)) return null;
  return { id, pocketId, amountMinor: amount, currency: item.currency,
    category: item.category, description: item.description, date: item.date,
    payerId: item.payerId, participantIds: ids as string[], createdBy: item.createdBy, splitMode: mode, splitValues: values, settlementLocked: item.settlementLocked === true };
}

export function readSettlement(id: string,pocketId: string,item: Record<string,unknown>): Settlement | null {
  if (typeof item.amountMinor !== "number" || !Number.isSafeInteger(item.amountMinor) || item.amountMinor <= 0 ||
      item.amountMinor > 1000000000 || (item.currency !== "RON" && item.currency !== "EUR") ||
      typeof item.fromId !== "string" || typeof item.toId !== "string" || item.fromId === item.toId ||
      typeof item.date !== "string" || !validSharedDate(item.date) ||
      !["pending","confirmed","rejected","cancelled"].includes(String(item.status))) return null;
  return {id,pocketId,amountMinor:item.amountMinor,currency:item.currency,
    fromId:item.fromId,toId:item.toId,date:item.date,status:item.status as Settlement["status"],
    expenseId:typeof item.expenseId==="string" && item.expenseId ? item.expenseId : undefined};
}

export function pocketSettlementMode(pocket: Pocket, settlements: Settlement[]): "net" | "expense" {
  return pocket.settlementMode || (settlements.some(item=>!item.expenseId) || Object.keys(pocket.memberLeftAt || {}).length>0 ? "net" : "expense");
}

export function expenseObligations(rows:SharedExpense[],settlements:Settlement[]) {
  return rows.flatMap(row=>row.participantIds.filter(id=>id!==row.payerId).flatMap(fromId=>{
    const share=shareMinor(row,fromId);
    if(share<=0) return [];
    const matching=settlements.filter(item=>item.expenseId===row.id && item.currency===row.currency && item.fromId===fromId && item.toId===row.payerId);
    const paidMinor=matching.filter(item=>item.status==="confirmed").reduce((sum,item)=>sum+item.amountMinor,0);
    const pendingMinor=matching.filter(item=>item.status==="pending").reduce((sum,item)=>sum+item.amountMinor,0);
    return [{
      expenseId:row.id, fromId,toId:row.payerId,currency:row.currency, shareMinor:share,
      paidMinor,pendingMinor,remainingMinor:Math.max(0,share-paidMinor),
      amountMinor:Math.max(0,share-paidMinor-pendingMinor),
      overpaidMinor:Math.max(0,paidMinor-share)
    }];
  }));
}

// All figures are from the signed-in member's perspective, never a counterparty's.
export function personalSettlementTotals(
  rows:SharedExpense[], settlements:Settlement[], obligations:ReturnType<typeof expenseObligations>,
  uid:string,currency:SharedCurrency, mode:"net"|"expense"
) {
  const personal = settlements.filter(item=>item.currency===currency && (item.fromId===uid || item.toId===uid));
  const sum = (status:Settlement["status"],side:"fromId"|"toId") => personal
    .filter(item=>item.status===status && item[side]===uid).reduce((total,item)=>total+item.amountMinor,0);
  const sent=sum("confirmed","fromId"), received=sum("confirmed","toId");
  const pendingSent=sum("pending","fromId"), pendingReceived=sum("pending","toId");
  const ownRows=rows.filter(row=>row.currency===currency);
  const balance=ownRows.reduce((total,row)=>total+(row.payerId===uid?row.amountMinor:0)-shareMinor(row,uid),0)+sent-received;
  const ownObligations=obligations.filter(item=>item.currency===currency && (item.fromId===uid || item.toId===uid));
  const toPay=mode==="net"?Math.max(0,-balance-pendingSent):ownObligations.filter(item=>item.fromId===uid).reduce((total,item)=>total+item.amountMinor,0);
  const toReceive=mode==="net"?Math.max(0,balance-pendingReceived):ownObligations.filter(item=>item.toId===uid).reduce((total,item)=>total+item.amountMinor,0);
  return {sent,received,pendingSent,pendingReceived,toPay,toReceive};
}