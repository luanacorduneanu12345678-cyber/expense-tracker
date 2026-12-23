export type TransferSuggestion = {
  fromId: string;
  toId: string;
  amountMinor: number;
};

// Positive = money to receive; negative = money to pay.
// Stable matching of the remaining aggregate balances, not the original bills.
export function planNetTransfers(balances: { id: string; balance: number }[]): TransferSuggestion[] {
  const debtors = balances.filter(row => row.balance < 0)
    .map(row => ({ id: row.id, remaining: -row.balance })).sort((a,b)=>a.id.localeCompare(b.id,"en"));
  const creditors = balances.filter(row => row.balance > 0)
    .map(row => ({ id: row.id, remaining: row.balance })).sort((a,b)=>a.id.localeCompare(b.id,"en"));
  const plan: TransferSuggestion[] = [];
  let i=0, j=0;
  while (i<debtors.length && j<creditors.length) {
    const from = debtors[i], to = creditors[j];
    const amountMinor = Math.min(from.remaining,to.remaining);
    if (amountMinor > 0) plan.push({fromId:from.id,toId:to.id,amountMinor});
    from.remaining -= amountMinor;
    to.remaining -= amountMinor;
    if (from.remaining === 0) i++;
    if (to.remaining === 0) j++;
  }
  return plan;
}