import { useState, type FormEvent } from "react";
import { collection, doc, setDoc, updateDoc, deleteDoc, serverTimestamp } from "firebase/firestore";
import { auth, db } from "./firebase";
import ReceiptScanner from "./ReceiptScanner";
import {
  type Pocket, type SharedExpense, type SharedCurrency, type SplitMode, type Settlement,
  shareMinor, toMinor, moneyMinor, sharedCategories, sharedToday, validSharedDate, validSplit, activeMembers,
} from "./sharedExpenses";

type Props = {
  pocket: Pocket;
  rows: SharedExpense[];
  settlements: Settlement[];
  uid: string;
  ready: boolean;
  defaultCurrency: SharedCurrency;
  onSaved: (id: string) => void;
};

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

export default function SharedPocketExpenses({ pocket, rows, settlements, uid, ready, defaultCurrency, onSaved }: Props) {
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

  const currencies: SharedCurrency[] = ["RON", "EUR"];
  const members = activeMembers(pocket);
  const readonly = pocket.archived || !members.includes(uid);
  const [settleTo,setSettleTo] = useState("");
  const [settleAmount,setSettleAmount] = useState("");
  const [settleCurrency,setSettleCurrency] = useState<SharedCurrency>(defaultCurrency);
  const [analysisMonth,setAnalysisMonth] = useState(sharedToday().slice(0,7));
  const label = (id: string) => (pocket.memberNames[id] || "Member") + (id === uid ? " (You)" : "");
  const sorted = [...rows].sort((a,b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  const minor = toMinor(draft.amount);
  const splitValues = draft.splitMode === "Equal" ? [] :
    draft.participantIds.map(id => toMinor(draft.splitText[id] || "") || 0);
  const preview = minor !== null && validSplit(minor,draft.participantIds,draft.splitMode,splitValues)
    ? { amountMinor: minor, participantIds: draft.participantIds, splitMode:draft.splitMode,splitValues } : null;

  function canEdit(row: SharedExpense) {
    return ready && !readonly && members.includes(row.payerId) && row.participantIds.every(id=>members.includes(id)) && (pocket.ownerId === uid || row.createdBy === uid);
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
  }

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !ready || readonly || auth.currentUser?.uid !== uid) return;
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
    const settled = settlements.filter(s=>s.currency===currency && s.status==="confirmed")
      .reduce((sum,s)=>sum+(s.fromId===member?s.amountMinor:0)-(s.toId===member?s.amountMinor:0),0);
    return { total, paid, share, balance: paid - share + settled };
  }

  async function createSettlement(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const amountMinor=toMinor(settleAmount);
    if(!amountMinor || settleTo===uid || !members.includes(settleTo) || readonly || !ready || busy || auth.currentUser?.uid!==uid) {
      setError("Enter a valid reimbursement amount and recipient.");return;
    }
    const mine=totals(settleCurrency,uid).balance;
    const theirs=totals(settleCurrency,settleTo).balance;
    const pendingOut=settlements.filter(s=>s.status==="pending" && s.currency===settleCurrency && s.fromId===uid).reduce((a,s)=>a+s.amountMinor,0);
    const pendingIn=settlements.filter(s=>s.status==="pending" && s.currency===settleCurrency && s.toId===settleTo).reduce((a,s)=>a+s.amountMinor,0);
    if(amountMinor>Math.min(-mine-pendingOut,theirs-pendingIn)){
      setError("Amount exceeds the outstanding balance.");return;
    }
    setBusy(true);setError("");
    try {
      await setDoc(doc(collection(db,"pockets",pocket.id,"settlements")),{
        amountMinor,currency:settleCurrency,fromId:uid,toId:settleTo,date:sharedToday(),status:"pending",createdAt:serverTimestamp()
      });
      setSettleAmount("");
    } catch(err){console.error(err);setError("Unable to record reimbursement.");}
    finally{setBusy(false);}
  }

  async function resolveSettlement(item:Settlement,status:"confirmed"|"rejected"|"cancelled"){
    if(busy || readonly || !ready || auth.currentUser?.uid!==uid) return;
    if(!window.confirm(status==="confirmed"?"Confirm that you received this payment?":"Update this reimbursement?"))return;
    setBusy(true);setError("");
    try{await updateDoc(doc(db,"pockets",pocket.id,"settlements",item.id),{status,resolvedAt:serverTimestamp()});}
    catch(err){console.error(err);setError("Unable to update reimbursement.");}
    finally{setBusy(false);}
  }

  return (
    <details className="shared-expenses-details">
      <summary>Expenses ({rows.length})</summary>
      {!ready && <p className="pocket-caption">Shared totals are not fully synchronized.</p>}
      <div className="shared-totals-grid">
        {currencies.map(currency => {
          const t = totals(currency, uid);
          return <div key={currency} className="shared-currency-summary">
            <strong>{currency}</strong>
            <dl>
              <dt>Total Spending</dt><dd>{moneyMinor(t.total,currency)}</dd>
              <dt>Your Share</dt><dd>{moneyMinor(t.share,currency)}</dd>
              <dt>You Paid</dt><dd>{moneyMinor(t.paid,currency)}</dd>
              <dt>Your Balance</dt><dd>{moneyMinor(t.balance,currency)}</dd>
            </dl>
          </div>;
        })}
      </div>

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

      {error && <p className="pocket-notice" role="alert">{error}</p>}

      <details className="pocket-members shared-transactions">
        <summary>Transactions ({rows.length})</summary>
        {sorted.length === 0 && <p className="empty">No shared expenses yet.</p>}
        {sorted.map(row => (
          <div className="shared-transaction" key={row.id}>
            <div className="pocket-list-heading">
              <strong>{row.description || row.category}</strong>
              <strong>{moneyMinor(row.amountMinor,row.currency)}</strong>
            </div>
            <p className="pocket-caption">{row.category} · {row.date} · Paid by {label(row.payerId)}</p>
            <p className="pocket-caption">Your share: {moneyMinor(shareMinor(row,uid),row.currency)} · {row.participantIds.length} participants</p>
            {canEdit(row) && <div className="pocket-actions">
              <button type="button" className="redesign-button" disabled={busy} onClick={() => edit(row)}>Edit</button>
              <button type="button" className="delete-button" disabled={busy} onClick={() => void remove(row)}>Delete</button>
            </div>}
          </div>
        ))}
      </details>

      <details className="pocket-members">
        <summary>Members &amp; Balances</summary>
        {pocket.memberIds.map(id => <div key={id} className="shared-transaction">
          <strong>{label(id)}</strong>
          {currencies.map(currency => {
            const t = totals(currency,id);
            return <p key={currency} className="pocket-caption">
              {currency}: {t.balance > 0 ? "To receive" : t.balance < 0 ? "To pay" : "Balanced"} {moneyMinor(Math.abs(t.balance),currency)}
            </p>;
          })}
        </div>)}
        <p className="pocket-caption">Balances include confirmed reimbursements only.</p>
      </details>

      <details className="pocket-members">
        <summary>Settle Up</summary>
        <p className="pocket-caption">Record a real payment already made. This does not transfer money or create a new expense.</p>
        {!readonly && <form className="shared-expense-form" onSubmit={createSettlement}>
          <label>Recipient<select value={settleTo} required onChange={e=>setSettleTo(e.target.value)}>
            <option value="">Select member</option>
            {members.filter(id=>id!==uid).map(id=><option key={id} value={id}>{label(id)}</option>)}
          </select></label>
          <label>Currency<select value={settleCurrency} onChange={e=>setSettleCurrency(e.target.value as SharedCurrency)}>
            {currencies.map(c=><option key={c}>{c}</option>)}
          </select></label>
          <label>Amount paid<input inputMode="decimal" value={settleAmount} required onChange={e=>setSettleAmount(e.target.value)}/></label>
          <button type="submit" className="redesign-button" disabled={busy||!ready}>Record Payment</button>
        </form>}
        {settlements.length===0 && <p className="pocket-caption">No reimbursements yet.</p>}
        {[...settlements].sort((a,b)=>b.date.localeCompare(a.date)).map(item=><div key={item.id} className="shared-transaction">
          <strong>{moneyMinor(item.amountMinor,item.currency)}</strong>
          <p className="pocket-caption">{label(item.fromId)} to {label(item.toId)} · {item.date} · {item.status}</p>
          {!readonly && item.status==="pending" && members.includes(item.fromId) && members.includes(item.toId) && <div className="pocket-actions">
            {item.toId===uid && <>
              <button type="button" className="redesign-button" disabled={busy} onClick={()=>void resolveSettlement(item,"confirmed")}>Confirm Received</button>
              <button type="button" className="redesign-button" disabled={busy} onClick={()=>void resolveSettlement(item,"rejected")}>Reject</button>
            </>}
            {item.fromId===uid && <button type="button" className="redesign-button" disabled={busy} onClick={()=>void resolveSettlement(item,"cancelled")}>Cancel Request</button>}
          </div>}
        </div>)}
      </details>

      <details className="pocket-members">
        <summary>Pocket Analytics</summary>
        <label className="shared-expense-form">Month<input type="month" value={analysisMonth} onChange={e=>setAnalysisMonth(e.target.value)}/></label>
        {currencies.map(currency=>{
          const monthly=rows.filter(row=>row.currency===currency && row.date.startsWith(analysisMonth));
          const total=monthly.reduce((a,row)=>a+row.amountMinor,0);
          const categories=sharedCategories.map(category=>({category,value:monthly.filter(row=>row.category===category).reduce((a,row)=>a+row.amountMinor,0)})).filter(item=>item.value>0).sort((a,b)=>b.value-a.value);
          return <div key={currency} className="shared-transaction">
            <strong>{currency} · {moneyMinor(total,currency)}</strong>
            {categories.map(item=><div key={item.category} className="pocket-category-row">
              <div className="pocket-list-heading"><span>{item.category}</span><strong>{moneyMinor(item.value,currency)}</strong></div>
              <div className="pocket-category-track"><div style={{width:100*item.value/total+"%"}}/></div>
            </div>)}
          </div>;
        })}
      </details>
    </details>
  );
}