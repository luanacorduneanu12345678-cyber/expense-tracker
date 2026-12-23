import { useState, type FormEvent } from "react";
import { collection, doc, setDoc, updateDoc, deleteDoc, serverTimestamp } from "firebase/firestore";
import { auth, db } from "./firebase";
import ReceiptScanner from "./ReceiptScanner";
import {
  type Pocket, type SharedExpense, type SharedCurrency,
  shareMinor, toMinor, moneyMinor, sharedCategories, sharedToday, validSharedDate,
} from "./sharedExpenses";

type Props = {
  pocket: Pocket;
  rows: SharedExpense[];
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
};

export default function SharedPocketExpenses({ pocket, rows, uid, ready, defaultCurrency, onSaved }: Props) {
  function fresh(): Draft {
    return { amount: "", currency: defaultCurrency, category: sharedCategories[0],
      description: "", date: sharedToday(), payerId: uid,
      participantIds: [...pocket.memberIds] };
  }
  const [draft, setDraft] = useState<Draft>(fresh);
  const [mode, setMode] = useState<"closed" | "choose" | "manual" | "receipt">("closed");
  const [editId, setEditId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const currencies: SharedCurrency[] = ["RON", "EUR"];
  const members = pocket.memberIds;
  const label = (id: string) => (pocket.memberNames[id] || "Member") + (id === uid ? " (You)" : "");
  const sorted = [...rows].sort((a,b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  const minor = toMinor(draft.amount);
  const preview = minor !== null && draft.participantIds.length > 0
    ? { amountMinor: minor, participantIds: draft.participantIds } : null;

  function canEdit(row: SharedExpense) {
    return ready && !pocket.archived && (pocket.ownerId === uid || row.createdBy === uid);
  }

  function start() {
    setDraft(fresh()); setEditId(null); setError(""); setMode("choose");
  }

  function edit(row: SharedExpense) {
    setDraft({ amount: (row.amountMinor / 100).toFixed(2), currency: row.currency,
      category: row.category, description: row.description, date: row.date,
      payerId: row.payerId, participantIds: [...row.participantIds] });
    setEditId(row.id); setError(""); setMode("manual");
  }

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !ready || pocket.archived || auth.currentUser?.uid !== uid) return;
    if (minor === null || !draft.participantIds.length ||
        minor < draft.participantIds.length || !validSharedDate(draft.date) ||
        !members.includes(draft.payerId) || draft.participantIds.some(id => !members.includes(id))) {
      setError("Enter a valid amount, date and at least one participant. Each participant must have at least one cent / ban.");
      return;
    }
    setBusy(true); setError("");
    try {
      const fields = { amountMinor: minor, currency: draft.currency, category: draft.category,
        description: draft.description.trim(), date: draft.date, payerId: draft.payerId,
        participantIds: draft.participantIds };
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
    return { total, paid, share, balance: paid - share };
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

      {!pocket.archived && (
        <button type="button" className="redesign-button shared-add-toggle"
          disabled={!ready || busy} aria-expanded={mode !== "closed"}
          onClick={() => mode === "closed" ? start() : (setMode("closed"),setEditId(null))}>
          {mode === "closed" ? "+ Add Shared Expense" : "Close Expense Form"}
        </button>
      )}

      {mode === "choose" && !pocket.archived && <div className="expense-methods shared-methods">
        <button type="button" className="expense-method" onClick={() => setMode("manual")}>Manual Entry</button>
        <button type="button" className="expense-method" onClick={() => setMode("receipt")}>With Receipt</button>
      </div>}

      {mode === "receipt" && !pocket.archived && <>
        <button type="button" className="entry-back" onClick={() => setMode("choose")}>Back</button>
        <ReceiptScanner onApply={receipt => {
          setDraft(previous => ({ ...previous, amount: receipt.amount, date: receipt.date,
            currency: receipt.currency || previous.currency, description: receipt.merchant }));
          setMode("manual");
        }}/>
      </>}

      {mode === "manual" && !pocket.archived && (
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
          <fieldset className="shared-participants">
            <legend>Equal Split — Select Participants</legend>
            {members.map(id => <label key={id} className="shared-participant">
              <input type="checkbox" checked={draft.participantIds.includes(id)} disabled={busy}
                onChange={e => setDraft(previous => ({...previous,participantIds:e.target.checked
                  ? [...previous.participantIds,id] : previous.participantIds.filter(value=>value!==id)}))}/>
              <span>{label(id)}</span>
              <strong>{preview && draft.participantIds.includes(id) ? moneyMinor(shareMinor(preview,id),draft.currency) : ""}</strong>
            </label>)}
          </fieldset>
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
        {members.map(id => <div key={id} className="shared-transaction">
          <strong>{label(id)}</strong>
          {currencies.map(currency => {
            const t = totals(currency,id);
            return <p key={currency} className="pocket-caption">
              {currency}: {t.balance > 0 ? "To receive" : t.balance < 0 ? "To pay" : "Balanced"} {moneyMinor(Math.abs(t.balance),currency)}
            </p>;
          })}
        </div>)}
        <p className="pocket-caption">Balances are before reimbursements.</p>
      </details>
    </details>
  );
}
