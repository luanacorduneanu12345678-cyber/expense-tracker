import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { collection, doc, setDoc, updateDoc, deleteDoc, serverTimestamp, writeBatch } from "firebase/firestore";
import { auth, db } from "./firebase";
import ReceiptScanner from "./ReceiptScanner";
import { planNetTransfers } from "./pocketSettlementPlan";
import {
  type Pocket, type SharedExpense, type SharedCurrency, type SplitMode, type Settlement,
  shareMinor, toMinor, moneyMinor, sharedCategories, sharedToday, validSharedDate, validSplit, activeMembers, expenseObligations, pocketSettlementMode, personalSettlementTotals,
} from "./sharedExpenses";

type Props = {
  children?: ReactNode;
  pocket: Pocket;
  rows: SharedExpense[];
  settlements: Settlement[];
  uid: string;
  ready: boolean;
  defaultCurrency: SharedCurrency;
  onSaved: (id: string) => void;
};

type PaymentPlan = {
  fromId: string; toId: string; currency: SharedCurrency; amountMinor: number;
  expenseId?: string; shareMinor?: number; paidMinor?: number; pendingMinor?: number; remainingMinor?: number; overpaidMinor?: number;
};

// Group personal settlements by counterparty, direction and currency without
// showing other members' balances. A confirmed settlement is counted once.
function memberPaymentGroups(plans:PaymentPlan[], payments:Settlement[], uid:string, outgoing:boolean) {
  type Group = { id:string; currency:SharedCurrency; plans:PaymentPlan[]; waiting:Settlement[]; paid:number; remaining:number };
  const groups = new Map<string,Group>();
  const direction=outgoing?"fromId":"toId";
  const counterparty=outgoing?"toId":"fromId";
  function group(id:string,currency:SharedCurrency) {
    const key=JSON.stringify([id,currency]);
    let value=groups.get(key);
    if(!value) {
      value={id,currency,plans:[],waiting:[],paid:0,remaining:0};
      groups.set(key,value);
    }
    return value;
  }
  for(const plan of plans) {
    if(plan[direction]!==uid) continue;
    if(plan.amountMinor===0 && !(plan.overpaidMinor||0) && !(plan.remainingMinor||0)) continue;
    const value=group(plan[counterparty],plan.currency);
    value.plans.push(plan);
    value.remaining+=outgoing?plan.amountMinor:(plan.remainingMinor??plan.amountMinor);
  }
  for(const payment of payments) {
    if(payment[direction]!==uid || (payment.status!=="confirmed" && payment.status!=="pending")) continue;
    const value=group(payment[counterparty],payment.currency);
    if(payment.status==="confirmed") value.paid+=payment.amountMinor;
    else {
      value.waiting.push(payment);
      // Expense plans already include pending incoming money in remainingMinor.
      // Legacy net plans omit it, so add the pending amount only for legacy.
      if(!outgoing && !payment.expenseId) value.remaining+=payment.amountMinor;
    }
  }
  return Array.from(groups.values());
}

type Draft = {
  amount: string;
  currency: SharedCurrency;
  category: string;
  description: string;
  date: string;
  payerId: string;
  participantIds: string[];
  splitMode: SplitMode;
  splitText: Record<string,string>;
};

export default function SharedPocketExpenses({ pocket, rows, settlements, uid, ready, defaultCurrency, onSaved, children }: Props) {
  function fresh(): Draft {
    return { amount: "", currency: defaultCurrency, category: sharedCategories[0],
      description: "", date: sharedToday(), payerId: uid,
      participantIds: activeMembers(pocket), splitMode: "Equal", splitText: {} };
  }
  const [draft, setDraft] = useState<Draft>(fresh);
  const [mode, setMode] = useState<"closed" | "choose" | "manual" | "receipt">("closed");
  const [editId, setEditId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const entryRef = useRef<HTMLDivElement>(null);
  const [paymentMessage, setPaymentMessage] = useState("");
  const [paymentError, setPaymentError] = useState("");

  const currencies: SharedCurrency[] = ["RON", "EUR"];
  const members = activeMembers(pocket);
  const readonly = pocket.archived || Boolean(pocket.deleting) || !members.includes(uid);
  const [settleTo,setSettleTo] = useState("");
  const [settleExpenseId,setSettleExpenseId] = useState("");
  const settlementMode = pocketSettlementMode(pocket,settlements);
  const modeConflict = settlements.some(item=>settlementMode==="expense" ? !item.expenseId : Boolean(item.expenseId));
  const obligations = expenseObligations(rows,settlements);
  const myObligations = obligations.filter(item=>item.fromId===uid || item.toId===uid);
  const billName = (expenseId?:string) => {
    const row=rows.find(item=>item.id===expenseId);
    return row ? (row.description || row.category)+" · "+row.date : expenseId ? "Previous expense" : "Group payment";
  };
  const [settleAmount,setSettleAmount] = useState("");
  const [settleCurrency,setSettleCurrency] = useState<SharedCurrency>(defaultCurrency);
  const label = (id: string) => (pocket.memberNames[id] || "Member") + (id === uid ? " (You)" : "");
  const sorted = [...rows].sort((a,b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  const minor = toMinor(draft.amount);
  const splitValues = draft.splitMode === "Equal" ? [] :
    draft.participantIds.map(id => toMinor(draft.splitText[id] || "") || 0);
  const preview = minor !== null && validSplit(minor,draft.participantIds,draft.splitMode,splitValues)
    ? { amountMinor: minor, participantIds: draft.participantIds, splitMode:draft.splitMode,splitValues } : null;

  function canEdit(row: SharedExpense) {
    return ready && !readonly && !row.settlementLocked && members.includes(row.payerId) && row.participantIds.every(id=>members.includes(id)) && (pocket.ownerId === uid || row.createdBy === uid);
  }

  function start() {
    setDraft(fresh()); setEditId(null); setError(""); setMode("choose");
  }

  function edit(row: SharedExpense) {
    setDraft({ amount: (row.amountMinor / 100).toFixed(2), currency: row.currency,
      category: row.category, description: row.description, date: row.date,
      payerId: row.payerId, participantIds: [...row.participantIds],
      splitMode: row.splitMode || "Equal",
      splitText: Object.fromEntries(row.participantIds.map((id,i)=>[id,((row.splitValues?.[i] || 0)/100).toFixed(2)])) });
    setEditId(row.id); setError(""); setMode("manual");
    requestAnimationFrame(() => entryRef.current?.scrollIntoView({block:"start",behavior:"smooth"}));
  }

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !ready || readonly || auth.currentUser?.uid !== uid) return;
    if(editId && !rows.some(row=>row.id===editId && canEdit(row))) {
      setError("This expense can no longer be edited because a payment has been linked to it.");return;
    }
    if (minor === null || !draft.participantIds.length ||
        !preview || !validSharedDate(draft.date) ||
        !members.includes(draft.payerId) || draft.participantIds.some(id => !members.includes(id))) {
      setError("Check the amount, date and participants. Custom amounts must add up to the total; percentages must add up to 100%.");
      return;
    }
    setBusy(true); setError("");
    try {
      const fields = { amountMinor: minor, currency: draft.currency, category: draft.category,
        description: draft.description.trim(), date: draft.date, payerId: draft.payerId,
        participantIds: draft.participantIds, splitMode: draft.splitMode, splitValues };
      const ref = editId ? doc(db, "pockets", pocket.id, "expenses", editId)
        : doc(collection(db, "pockets", pocket.id, "expenses"));
      if (editId) await updateDoc(ref, fields);
      else {
        await setDoc(ref, { ...fields, createdBy: uid, createdAt: serverTimestamp() });
        onSaved("shared:" + pocket.id + ":" + ref.id);
      }
      setMode("closed"); setEditId(null); setDraft(fresh());
    } catch (err) {
      console.error(err); setError("Unable to save the shared expense. Check your connection and permissions.");
    } finally { setBusy(false); }
  }

  async function remove(row: SharedExpense) {
    if (busy || !canEdit(row) || auth.currentUser?.uid !== uid) return;
    if (!window.confirm("Delete this shared expense for all participants?")) return;
    setBusy(true); setError("");
    try { await deleteDoc(doc(db, "pockets", pocket.id, "expenses", row.id)); }
    catch (err) { console.error(err); setError("Unable to delete the shared expense."); }
    finally { setBusy(false); }
  }

  function totals(currency: SharedCurrency, member: string) {
    const list = rows.filter(row => row.currency === currency);
    const total = list.reduce((sum,row) => sum + row.amountMinor, 0);
    const paid = list.reduce((sum,row) => sum + (row.payerId === member ? row.amountMinor : 0), 0);
    const share = list.reduce((sum,row) => sum + shareMinor(row,member), 0);
    const confirmed = settlements.filter(s=>s.currency===currency && s.status==="confirmed");
    const sent = confirmed.reduce((sum,s)=>sum+(s.fromId===member?s.amountMinor:0),0);
    const received = confirmed.reduce((sum,s)=>sum+(s.toId===member?s.amountMinor:0),0);
    return { total, paid, share, sent, received, balance: paid - share + sent - received };
  }

  const pending = settlements.filter(item => item.status==="pending");
  const myPayments = settlements.filter(item=>item.fromId===uid || item.toId===uid);
  const pendingForMe = myPayments.filter(item=>item.status==="pending");
  const pendingIncoming = pendingForMe.filter(item=>item.toId===uid);
  const legacyPlans = currencies.flatMap(currency => {
    const available = members.map(id => {
      const confirmed = totals(currency,id).balance;
      const outgoing = pending.filter(item=>item.currency===currency && item.fromId===id).reduce((sum,item)=>sum+item.amountMinor,0);
      const incoming = pending.filter(item=>item.currency===currency && item.toId===id).reduce((sum,item)=>sum+item.amountMinor,0);
      return {id,balance:confirmed+outgoing-incoming};
    });
    // Do not suggest extra payments while pending requests conflict with current balances.
    const inconsistent = available.some(item => {
      const confirmed = totals(currency,item.id).balance;
      return (confirmed<=0 && item.balance>0) || (confirmed>=0 && item.balance<0);
    });
    if (inconsistent || available.reduce((sum,item)=>sum+item.balance,0)!==0) return [];
    return planNetTransfers(available).map(item=>({...item,currency}));
  });
  const plans:PaymentPlan[] = settlementMode==="expense" ? obligations : legacyPlans;
  const myPlans = plans.filter(item=>item.fromId===uid || item.toId===uid);
  const selectedPlan = myPlans.find(item=>item.fromId===uid && item.toId===settleTo && item.currency===settleCurrency && (item.expenseId||"")===settleExpenseId);
  const maxPayment = selectedPlan?.amountMinor ?? 0;
  const proposedAmount = toMinor(settleAmount);
  const paymentValid = !modeConflict && proposedAmount!==null && proposedAmount<=maxPayment;

  function choosePayment(plan:PaymentPlan) {
    setSettleTo(plan.toId);setSettleCurrency(plan.currency);setSettleExpenseId(plan.expenseId||"");
    setSettleAmount((plan.amountMinor/100).toFixed(2));
    setPaymentMessage("");setPaymentError("");
  }

  async function createSettlement(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if(readonly || !ready || busy || auth.currentUser?.uid!==uid) return;
    if(proposedAmount===null || !paymentValid || !members.includes(settleTo)) {
      setPaymentError("Enter an amount above zero and no larger than the current suggested payment.");return;
    }
    const amountMinor=proposedAmount;
    setBusy(true);setPaymentError("");setPaymentMessage("");
    try {
      const ref=doc(collection(db,"pockets",pocket.id,"settlements"));
      const batch=writeBatch(db);
      if(!pocket.settlementMode) batch.update(doc(db,"pockets",pocket.id),{settlementMode,settlementModeFirstPaymentId:ref.id});
      if(settlementMode==="expense") {
        const expense=rows.find(row=>row.id===settleExpenseId);
        if(!expense) throw new Error("Expense unavailable.");
        if(!expense.settlementLocked) batch.update(doc(db,"pockets",pocket.id,"expenses",expense.id),{settlementLocked:true,lockSettlementId:ref.id});
      }
      batch.set(ref,{
        amountMinor,currency:settleCurrency,fromId:uid,toId:settleTo,date:sharedToday(),status:"pending",createdAt:serverTimestamp(),
        ...(settlementMode==="expense"?{expenseId:settleExpenseId}:{})
      });
      await batch.commit();
      setSettleAmount("");setSettleTo("");setSettleExpenseId("");
      setPaymentMessage("Recorded "+moneyMinor(amountMinor,settleCurrency)+". Waiting for "+label(settleTo)+" to confirm receipt.");
    } catch(err){console.error(err);setPaymentError("Unable to record payment. Check your connection and permissions.");}
    finally{setBusy(false);}
  }

  async function resolveSettlement(item:Settlement,status:"confirmed"|"rejected"|"cancelled"){
    if(busy || readonly || !ready || auth.currentUser?.uid!==uid || item.status!=="pending") return;
    if(status==="cancelled" ? item.fromId!==uid : item.toId!==uid) return;
    if(!window.confirm(status==="confirmed"?"Confirm you actually received "+moneyMinor(item.amountMinor,item.currency)+" from "+label(item.fromId)+"?":"Update this reimbursement?"))return;
    setBusy(true);setPaymentError("");setPaymentMessage("");
    try{
      await updateDoc(doc(db,"pockets",pocket.id,"settlements",item.id),{status,resolvedAt:serverTimestamp()});
      setPaymentMessage(status==="confirmed"?"Received "+moneyMinor(item.amountMinor,item.currency)+". Your balance has been updated.":status==="rejected"?"Payment rejected. Balances are unchanged.":"Payment cancelled. Balances are unchanged.");
    }
    catch(err){console.error(err);setPaymentError("Unable to update reimbursement.");}
    finally{setBusy(false);}
  }

  return (
    <div className="shared-pocket-sections">
      {!ready && <p className="pocket-caption">Shared totals are not fully synchronized.</p>}
      <div className="shared-entry-area" ref={entryRef}>
      {!readonly && (
        <button type="button" className="redesign-button shared-add-toggle"
          disabled={!ready || busy} aria-expanded={mode !== "closed"}
          onClick={() => mode === "closed" ? start() : (setMode("closed"),setEditId(null))}>
          {mode === "closed" ? "+ Add Shared Expense" : "Close Expense Form"}
        </button>
      )}

      {mode === "choose" && !readonly && <div className="expense-methods shared-methods">
        <button type="button" className="expense-method" onClick={() => setMode("manual")}>Manual Entry</button>
        <button type="button" className="expense-method" onClick={() => setMode("receipt")}>With Receipt</button>
      </div>}

      {mode === "receipt" && !readonly && <>
        <button type="button" className="entry-back" onClick={() => setMode("choose")}>Back</button>
        <ReceiptScanner onApply={receipt => {
          setDraft(previous => ({ ...previous, amount: receipt.amount, date: receipt.date,
            currency: receipt.currency || previous.currency, description: receipt.merchant }));
          setMode("manual");
        }}/>
      </>}

      {mode === "manual" && !readonly && (
        <form className="shared-expense-form" onSubmit={save}>
          <h3>{editId ? "Edit Shared Expense" : "New Shared Expense"}</h3>
          <label>Amount
            <input value={draft.amount} inputMode="decimal" required disabled={busy}
              onChange={e => setDraft({...draft,amount:e.target.value})}/>
          </label>
          <label>Currency
            <select value={draft.currency} disabled={busy} onChange={e => setDraft({...draft,currency:e.target.value as SharedCurrency})}>
              {currencies.map(c => <option key={c}>{c}</option>)}
            </select>
          </label>
          <label>Category
            <select value={draft.category} disabled={busy} onChange={e => setDraft({...draft,category:e.target.value})}>
              {sharedCategories.map(c => <option key={c}>{c}</option>)}
            </select>
          </label>
          <label>Description
            <input value={draft.description} maxLength={500} disabled={busy} onChange={e => setDraft({...draft,description:e.target.value})}/>
          </label>
          <label>Expense Date
            <input type="date" value={draft.date} required disabled={busy} onChange={e => setDraft({...draft,date:e.target.value})}/>
          </label>
          <label>Paid by
            <select value={draft.payerId} disabled={busy} onChange={e => setDraft({...draft,payerId:e.target.value})}>
              {members.map(id => <option key={id} value={id}>{label(id)}</option>)}
            </select>
          </label>
          <label>Split Method
            <select value={draft.splitMode} disabled={busy} onChange={e=>setDraft({...draft,splitMode:e.target.value as SplitMode,splitText:{}})}>
              <option value="Equal">Equal Split</option><option value="Custom">Custom Amount</option><option value="Percentage">Percentage</option>
            </select>
          </label>
          <fieldset className="shared-participants">
            <legend>Select Participants</legend>
            {members.map(id => <label key={id} className="shared-participant">
              <input type="checkbox" checked={draft.participantIds.includes(id)} disabled={busy}
                onChange={e => setDraft(previous => ({...previous,participantIds:e.target.checked
                  ? [...previous.participantIds,id] : previous.participantIds.filter(value=>value!==id)}))}/>
              <span>{label(id)}</span>
              {draft.splitMode!=="Equal" && draft.participantIds.includes(id) && <input
                className="shared-split-value" aria-label={label(id)+(draft.splitMode==="Percentage"?" percentage":" amount")}
                inputMode="decimal" value={draft.splitText[id]||""} disabled={busy}
                onChange={e=>setDraft(previous=>({...previous,splitText:{...previous.splitText,[id]:e.target.value}}))}/>}
              <strong>{preview && draft.participantIds.includes(id) ? moneyMinor(shareMinor(preview,id),draft.currency) : ""}</strong>
            </label>)}
          </fieldset>
          {draft.splitMode!=="Equal" && <p className="pocket-caption">{draft.splitMode==="Percentage"?"Enter percentages totalling 100%.":"Enter individual amounts totalling the expense."}</p>}
          <button type="submit" className="redesign-button" disabled={busy || !ready}>
            {busy ? "Saving..." : editId ? "Save Changes" : "Save Shared Expense"}
          </button>
        </form>
      )}

      {mode !== "closed" && error && <p className="pocket-notice" role="alert">{error}</p>}
      </div>

      {children}

      <details className="shared-expenses-details pocket-transaction-section">
        <summary>
          <span>Transactions</span>
          <span className="pocket-transaction-totals">
            {currencies.map(currency => <span key={currency}>{moneyMinor(totals(currency,uid).total,currency)}</span>)}
          </span>
        </summary>
        <div className="shared-totals-grid">
          {currencies.map(currency => {
            const t=totals(currency,uid);
            return <details key={currency} className="shared-currency-summary pocket-currency-expand">
              <summary><strong>{currency}</strong><span>{moneyMinor(t.total,currency)}</span></summary>
              <dl>
                <dt>Total Expenses</dt><dd>{moneyMinor(t.total,currency)}</dd>
                <dt>Your Share</dt><dd>{moneyMinor(t.share,currency)}</dd>
                <dt>You Paid for Expenses</dt><dd>{moneyMinor(t.paid,currency)}</dd>
                <dt>Reimbursements Sent</dt><dd>{moneyMinor(t.sent,currency)}</dd>
                <dt>Reimbursements Received</dt><dd>{moneyMinor(t.received,currency)}</dd>
                {settlementMode==="expense" ? <>
                  <dt>Still to Pay</dt><dd>{moneyMinor(myObligations.filter(item=>item.fromId===uid && item.currency===currency).reduce((sum,item)=>sum+item.remainingMinor,0),currency)}</dd>
                  <dt>Still to Receive</dt><dd>{moneyMinor(myObligations.filter(item=>item.toId===uid && item.currency===currency).reduce((sum,item)=>sum+item.remainingMinor,0),currency)}</dd>
                </> : <>
                  <dt>{t.balance>0?"Still to Receive":t.balance<0?"Still to Pay":"Settled Up"}</dt>
                  <dd>{moneyMinor(Math.abs(t.balance),currency)}</dd>
                </>}
              </dl>
            </details>;
          })}
        </div>

      <details className="pocket-members shared-transactions">
        <summary>All Transactions</summary>
        {sorted.length === 0 && <p className="empty">No shared expenses yet.</p>}
        {sorted.map(row => (
          <div className="shared-transaction" key={row.id}>
            <div className="pocket-list-heading">
              <strong>{row.description || row.category}</strong>
              <strong>{moneyMinor(row.amountMinor,row.currency)}</strong>
            </div>
            <p className="pocket-caption">{row.category} · {row.date} · Paid by {label(row.payerId)}</p>
            <p className="pocket-caption">Your share: {moneyMinor(shareMinor(row,uid),row.currency)} · {row.participantIds.length} participants</p>
            {row.settlementLocked && <p className="pocket-caption">Locked because a reimbursement has been recorded.</p>}
            {canEdit(row) && <div className="pocket-actions">
              <button type="button" className="redesign-button" disabled={busy} onClick={() => edit(row)}>Edit</button>
              <button type="button" className="delete-button" disabled={busy} onClick={() => void remove(row)}>Delete</button>
            </div>}
          </div>
        ))}
      </details>

      </details>

      {mode === "closed" && error && <p className="pocket-notice" role="alert">{error}</p>}
      <details className="pocket-members pocket-settle-section">
        <summary>
          <span>Settle Up
            {pendingIncoming.length>0 && <small className="pocket-confirmation-label">Payment to confirm</small>}
          </span>
        </summary>
        {modeConflict && <p className="pocket-notice" role="alert">This pocket contains incompatible payment methods. New payments are disabled; existing history is preserved.</p>}
        {paymentMessage && <p className="pocket-notice" role="status">{paymentMessage}</p>}
        {paymentError && <p className="pocket-notice" role="alert">{paymentError}</p>}
        {!ready ? <p className="pocket-caption">Waiting for complete balances.</p> : <>
        {settlementMode==="net" && <p className="pocket-caption">This pocket uses its original group balance method.</p>}
        <div className="shared-totals-grid">
          {currencies.map(currency=>{
            const personal=personalSettlementTotals(rows,myPayments,myObligations,uid,currency,settlementMode);
            // Outgoing recorded requests are not to be paid again. Incoming money remains
            // outstanding until the recipient confirms receiving it.
            const toReceive=settlementMode==="expense" ?
              myObligations.filter(item=>item.toId===uid && item.currency===currency).reduce((sum,item)=>sum+item.remainingMinor,0) :
              Math.max(0,totals(currency,uid).balance);
            return <div key={currency} className="shared-currency-summary my-settlement-currency">
              <h3>{currency}</h3>
              <dl className="personal-settlement-totals">
                <dt>Total to Pay</dt><dd>{moneyMinor(personal.toPay,currency)}</dd>
                <dt>Total to Receive</dt><dd>{moneyMinor(toReceive,currency)}</dd>
              </dl>
            </div>;
          })}
        </div>

        {([true,false] as const).map(outgoing=>{
          const direction = outgoing ? "fromId" : "toId";
          const groups=memberPaymentGroups(myPlans,myPayments,uid,outgoing)
            .sort((a,b)=>a.currency.localeCompare(b.currency)||label(a.id).localeCompare(label(b.id)));
          const waiting=groups.flatMap(group=>group.waiting);
          function paymentCard(suggestion:PaymentPlan) {
            const currency=suggestion.currency;
            const outgoing=suggestion.fromId===uid;
            const counterpart=outgoing?suggestion.toId:suggestion.fromId;
            return <details className="pocket-payment-card" key={currency+":"+(suggestion.expenseId||"net")+":"+suggestion.fromId+":"+suggestion.toId}>
              <summary><span className="pocket-list-heading">
                <strong>{billName(suggestion.expenseId)}</strong>
                <strong>{moneyMinor(suggestion.amountMinor,currency)}</strong>
              </span></summary>
              {suggestion.expenseId && <dl className="personal-settlement-totals">
                <dt>Total Paid</dt><dd>{moneyMinor(suggestion.paidMinor||0,currency)}</dd>
                <dt>Remaining</dt><dd>{moneyMinor(suggestion.amountMinor,currency)}</dd>
              </dl>}
              {(suggestion.overpaidMinor||0)>0 && <p className="pocket-notice">Confirmed payments exceed this share by {moneyMinor(suggestion.overpaidMinor||0,currency)}. Check the recorded payments.</p>}
              {suggestion.amountMinor>0 && !readonly && !modeConflict && members.includes(counterpart) && outgoing &&
                <button className="redesign-button" type="button" disabled={busy} onClick={()=>choosePayment(suggestion)}>Mark as Paid</button>}
              {suggestion.amountMinor>0 && !readonly && !modeConflict && members.includes(counterpart) && outgoing && counterpart===settleTo && currency===settleCurrency && (suggestion.expenseId||"")===settleExpenseId &&
                <form className="shared-expense-form" onSubmit={createSettlement}>
                  <label>Amount you paid<input inputMode="decimal" value={settleAmount} required disabled={busy} onChange={e=>setSettleAmount(e.target.value)}/></label>
                  <button className="entry-back" type="button" disabled={busy} onClick={()=>setSettleAmount((maxPayment/100).toFixed(2))}>Use Full Amount</button>
                  <p className="pocket-caption">Maximum: {moneyMinor(maxPayment,currency)}</p>
                  {paymentValid && proposedAmount!==null && <p className="pocket-caption">Remaining to record: {moneyMinor(maxPayment-proposedAmount,currency)}</p>}
                  {settleAmount && !paymentValid && <p className="pocket-caption" role="alert">Enter a positive amount up to the maximum.</p>}
                  <button type="submit" className="redesign-button" disabled={busy||!paymentValid}>Submit Payment</button>
                  <button type="button" className="entry-back" disabled={busy} onClick={()=>{setSettleTo("");setSettleAmount("");setSettleExpenseId("");}}>Cancel</button>
                </form>}
            </details>;
          }
          const unavailable=currencies.some(currency=>{
            const personal=personalSettlementTotals(rows,myPayments,myObligations,uid,currency,settlementMode);
            const expected=outgoing?personal.toPay:personal.toReceive;
            const suggested=groups.filter(group=>group.currency===currency).flatMap(group=>group.plans)
              .reduce((sum,item)=>sum+item.amountMinor,0);
            return expected>suggested;
          });
          return <details key={direction} className="pocket-members">
            <summary><span>{outgoing?"Payments to Make":"Payments to Receive"}
              {waiting.length>0 && <small className="pocket-confirmation-label">{outgoing?"Awaiting confirmation":"Payment to confirm"}</small>}
            </span></summary>
            {groups.map(group=>{
              const active=group.plans.filter(item=>item.amountMinor>0 || (item.overpaidMinor||0)>0);
              const pendingTotal=group.waiting.reduce((sum,item)=>sum+item.amountMinor,0);
              const key=JSON.stringify([group.id,group.currency]);
              const groupSummary=<>
                <span className="pocket-list-heading"><strong>{label(group.id)}</strong><strong>{group.currency}</strong></span>
                <span className="personal-settlement-summary">
                  <span><small>Total Paid: <strong>{moneyMinor(group.paid,group.currency)}</strong></small></span>
                  <span><small>Remaining: <strong>{moneyMinor(group.remaining,group.currency)}</strong></small></span>
                </span>
                {pendingTotal>0 && <small className="pocket-confirmation-label">{moneyMinor(pendingTotal,group.currency)} · Awaiting confirmation</small>}
              </>;
              if(!active.length && !group.waiting.length) return <div key={key} className="pocket-payment-card">{groupSummary}</div>;
              return <details key={key} className="pocket-payment-card">
                <summary><span>{groupSummary}</span></summary>
            {group.waiting.map(item=><details key={"pending:"+item.id} className="pocket-payment-card">
              <summary><span className="pocket-list-heading">
                <strong>{billName(item.expenseId)}</strong>
                <strong>{moneyMinor(item.amountMinor,item.currency)}</strong>
                <small className="pocket-confirmation-label">{outgoing?"Awaiting confirmation":"Confirm receipt"}</small>
              </span></summary>
              <p className="pocket-caption">{item.date}</p>
              {!readonly && members.includes(item.fromId) && members.includes(item.toId) && <div className="pocket-actions">
                {!outgoing ? <>
                  <button type="button" className="redesign-button" disabled={busy} onClick={()=>void resolveSettlement(item,"confirmed")}>Confirm Received</button>
                  <button type="button" className="delete-button" disabled={busy} onClick={()=>void resolveSettlement(item,"rejected")}>Reject</button>
                </> : <button type="button" className="delete-button" disabled={busy} onClick={()=>void resolveSettlement(item,"cancelled")}>Cancel Request</button>}
              </div>}
            </details>)}
                {active.map(paymentCard)}
              </details>;
            })}
            {unavailable && <p className="pocket-caption">An outstanding balance has no available payment suggestion.</p>}
            {!groups.length && !unavailable && <p className="pocket-caption">No outstanding payments.</p>}
          </details>;
        })}
        </>}
        {settleTo && !selectedPlan && <p className="pocket-caption">The suggested amount changed. Choose a current payment.</p>}
      </details>


    </div>
  );
}