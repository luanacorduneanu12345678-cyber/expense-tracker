import { useState, useEffect, useRef, type FormEvent } from "react";
import "./App.css";
import HelpDisclosure, { PageHelp } from "./HelpDisclosure";
import Pockets, { readPocketInvite } from "./Pockets";
import { useSharedPockets } from "./useSharedPockets";
import { shareMinor } from "./sharedExpenses";
import ReceiptScanner from "./ReceiptScanner";
import {
  onAuthStateChanged, signInWithPopup, GoogleAuthProvider, signOut,
  createUserWithEmailAndPassword, signInWithEmailAndPassword,
  type User,
} from "firebase/auth";
import { auth } from "./firebase";
import { collection, doc, setDoc, deleteDoc, updateDoc, onSnapshot } from "firebase/firestore";
import { db } from "./firebase";

type Currency = "RON" | "EUR";
type Theme = "blue" | "purple" | "green" | "black" | "white" | "pink" | "yellow" | "brown" | "orange" | "red";

type Expense = {
  id: string;
  amount: number;
  currency: Currency;
  category: string;
  description: string;
  date: string;
  sharedPocketId?: string;
  sharedPocketName?: string;
};

const categories = [
  "Food",
  "Transport",
  "Shopping",
  "Housing",
  "Entertainment",
  "Healthcare",
  "Education",
  "Other",
];

const currencies: Currency[] = ["RON", "EUR"];

const themes: Theme[] = [
  "blue",
  "purple",
  "green",
  "black",
  "white",
  "pink",
  "yellow",
  "brown",
  "orange",
  "red",
];

function getToday() {
  const date = new Date();

  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function formatMoney(amount: number, currency: Currency) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
  }).format(amount);
}

function getTotals(expenses: Expense[]): Record<Currency, number> {
  return expenses.reduce(
    (totals, expense) => {
      totals[expense.currency] += expense.amount;
      return totals;
    },
    { RON: 0, EUR: 0 }
  );
}

type Period = "Weekly" | "Monthly" | "Yearly";
const dayMs = 86400000;
function dateKey(d: Date) { return d.toISOString().slice(0, 10); }
function shiftDay(s: string, n: number) { return dateKey(new Date(Date.parse(s + "T00:00:00Z") + n * dayMs)); }
function periodBounds(anchor: string, period: Period): [string, string] {
  const d = new Date(anchor + "T00:00:00Z");
  const y = d.getUTCFullYear(), m = d.getUTCMonth();
  if (period === "Weekly") { const start = shiftDay(anchor, -((d.getUTCDay() + 6) % 7)); return [start, shiftDay(start, 6)]; }
  if (period === "Monthly") return [dateKey(new Date(Date.UTC(y,m,1))), dateKey(new Date(Date.UTC(y,m+1,0)))];
  if (period === "Yearly") return [`${y}-01-01`, `${y}-12-31`];
  return [anchor, anchor];
}
function CategoryAnalysis({ expenses }: { expenses: Expense[] }) {
  const [currency, setCurrency] = useState<Currency>("RON");
  const [period, setPeriod] = useState<Period>("Monthly");
  const [anchor, setAnchor] = useState(getToday);
  const [start, end] = periodBounds(anchor, period);

  const rows = expenses.filter(e =>
    e.currency === currency && e.date >= start && e.date <= end
  );

  const total = rows.reduce((sum, e) => sum + e.amount, 0);
  const grouped = new Map<string, number>();

  rows.forEach(e => {
    grouped.set(e.category, (grouped.get(e.category) ?? 0) + e.amount);
  });

  const colors = [
    "#38bdf8", "#a78bfa", "#34d399",
    "#fbbf24", "#fb7185", "#60a5fa",
    "#f97316", "#2dd4bf", "#94a3b8"
  ];

  let offset = 0;

  const parts = [...grouped]
    .sort((a, b) => b[1] - a[1])
    .map(([name, value], i) => {
      const from = offset;
      offset += value / total * 100;
      return {
        name, value, from, to: offset,
        color: colors[i % colors.length]
      };
    });

  const gradient = parts.map(p =>
    `${p.color} ${p.from}% ${p.to}%`
  ).join(",");

  function move(direction: number) {
    setAnchor(direction < 0
      ? shiftDay(start, -1)
      : shiftDay(end, 1));
  }

  const formatDate = (value: string) =>
    new Date(value + "T00:00:00Z").toLocaleDateString("en-GB", {
      day: "numeric", month: "short", year: "numeric",
      timeZone: "UTC"
    });

  const label = period === "Yearly"
    ? start.slice(0, 4)
    : period === "Monthly"
      ? new Date(start + "T00:00:00Z").toLocaleDateString("en-GB", {
          month: "long", year: "numeric", timeZone: "UTC"
        })
      : `${formatDate(start)} - ${formatDate(end)}`;

  return <section className="panel category-analysis-panel">
    <HelpDisclosure heading={<h2>Spending by Category</h2>} title="Spending by Category">
      Select RON or EUR and choose a week, month or year. Use the arrows to browse periods.
      The chart shows the total and the share of spending in each category.
    </HelpDisclosure>

    <div className="analysis-filters">
      <label>Currency
        <select value={currency}
          onChange={e => setCurrency(e.target.value as Currency)}>
          {currencies.map(c => <option key={c}>{c}</option>)}
        </select>
      </label>

      <label>Period
        <select value={period}
          onChange={e => setPeriod(e.target.value as Period)}>
          <option value="Weekly">Week</option>
          <option value="Monthly">Month</option>
          <option value="Yearly">Year</option>
        </select>
      </label>
    </div>

    <div className="period-navigation category-period">
      <button type="button" aria-label="Previous period"
        onClick={() => move(-1)}>{"<"}</button>
      <strong>{label}</strong>
      <button type="button" aria-label="Next period"
        onClick={() => move(1)}>{">"}</button>
    </div>

    {period === "Monthly" && <input
      className="category-month-picker"
      type="month"
      aria-label="Select month"
      value={anchor.slice(0, 7)}
      onChange={e => {
        if (/^\d{4}-\d{2}$/.test(e.target.value)) {
          setAnchor(e.target.value + "-01");
        }
      }}
    />}

    {parts.length > 0 ? <>
      <div className="analysis-donut"
        role="img"
        aria-label="Spending by category"
        style={{ background: `conic-gradient(${gradient})` }}>
        <span>{formatMoney(total, currency)}</span>
      </div>

      <div className="category-breakdown">
        {parts.map(p => <div key={p.name}>
          <i style={{ background: p.color }} />
          <span>{p.name}</span>
          <strong>{formatMoney(p.value, currency)}</strong>
          <small>{(p.value / total * 100).toFixed(1)}%</small>
        </div>)}
      </div>
    </> : <p className="empty">No expenses in this period.</p>}

    <div className="analysis-stats category-summary">
      <div>
        <small>Total Expenses</small>
        <strong>{formatMoney(total, currency)}</strong>
      </div>
      <div>
        <small>Top Spending Category</small>
        <strong>{parts[0]?.name ?? "None"}</strong>
      </div>
    </div>
  </section>;
}

function ExpenseAnalysis({ expenses, onClose }: { expenses: Expense[]; onClose: () => void }) {
  const [currency, setCurrency] = useState<Currency>("RON");
  const [period, setPeriod] = useState<Period>("Monthly");
  const [anchor, setAnchor] = useState(getToday);
  const [compareAnchor, setCompareAnchor] = useState(() => shiftDay(periodBounds(getToday(), "Monthly")[0], -1));
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [start,end] = periodBounds(anchor,period);
  const [prevStart,prevEnd] = periodBounds(compareAnchor,period);
  const valid = true;
  const labelPeriod = (d: string) => {
    const fmt = (value: string, opts: Intl.DateTimeFormatOptions) => new Date(value + "T00:00:00Z").toLocaleDateString("en-GB", {...opts, timeZone:"UTC"});
    if (period === "Yearly") return d.slice(0,4);
    if (period === "Monthly") return fmt(d,{month:"long",year:"numeric"});
    const last = shiftDay(d,6);
    return d.slice(0,7) === last.slice(0,7)
      ? `${Number(d.slice(8))}–${fmt(last,{day:"numeric",month:"short",year:"numeric"})}`
      : `${fmt(d,{day:"numeric",month:"short",...(d.slice(0,4)!==last.slice(0,4)?{year:"numeric"}: {})})} – ${fmt(last,{day:"numeric",month:"short",year:"numeric"})}`;
  };
  function movePeriod(d: string, direction: number) {
    if (direction < 0) return shiftDay(periodBounds(d,period)[0],-1);
    return shiftDay(periodBounds(d,period)[1],1);
  }
  function choosePeriod(d: string) {
    setAnchor(d); setCompareAnchor(shiftDay(periodBounds(d,period)[0],-1)); setSelectedCategory(null);
  }
  function periodPicker(label: string, value: string, onChange: (d:string)=>void) {
    return <div className="period-picker"><span>{label}</span><div className="period-navigation">
      <button type="button" aria-label={`Previous ${label.toLowerCase()}`} onClick={()=>onChange(movePeriod(value,-1))}>‹</button>
      <strong>{labelPeriod(value)}</strong>
      <button type="button" aria-label={`Next ${label.toLowerCase()}`} onClick={()=>onChange(movePeriod(value,1))}>›</button>
    </div></div>;
  }
  const money = (n: number) => formatMoney(n,currency);
  const sum = (rows: Expense[]) => rows.reduce((s,e) => s+e.amount,0);
  const rows = valid ? expenses.filter(e => e.currency === currency && e.date >= start && e.date <= end) : [];
  const previous = valid ? expenses.filter(e => e.currency === currency && e.date >= prevStart && e.date <= prevEnd) : [];
  const total = sum(rows), prior = sum(previous);
  const grouped = new Map<string,number>();
  rows.forEach(e => grouped.set(e.category,(grouped.get(e.category) ?? 0)+e.amount));
  const colors = ["#38bdf8","#a78bfa","#34d399","#fbbf24","#fb7185","#60a5fa","#f97316","#2dd4bf"];
  let offset = 0;
  const parts = [...grouped].sort((a,b)=>b[1]-a[1]).map(([name,value],i)=>{const from=offset; offset+=value/total*100; return {name,value,from,to:offset,color:colors[i%colors.length]};});
  const gradient = parts.map(p=>`${p.color} ${p.from}% ${p.to}%`).join(",");
  const monthly = period === "Yearly";
  const bucket = (items:Expense[]) => { const result = new Map<number,number>(); items.forEach(e=>{const k=monthly?Number(e.date.slice(5,7)):period==="Weekly"?Math.round((Date.parse(e.date)-Date.parse(periodBounds(e.date,"Weekly")[0]))/dayMs)+1:Number(e.date.slice(8,10)); result.set(k,(result.get(k)??0)+e.amount);}); return result; };
  const currentBuckets=bucket(rows), previousBuckets=bucket(previous);
  const count=monthly?12:period==="Weekly"?7:Math.max(Number(end.slice(8,10)),Number(prevEnd.slice(8,10)));
  const trend=Array.from({length:count},(_,i)=>({label:monthly?new Date(Date.UTC(2020,i,1)).toLocaleDateString("en-GB",{month:"short",timeZone:"UTC"}):period==="Weekly"?["Mon","Tue","Wed","Thu","Fri","Sat","Sun"][i]:String(i+1),current:currentBuckets.get(i+1)??0,previous:previousBuckets.get(i+1)??0}));
  const max=Math.max(1,...trend.flatMap(t=>[t.current,t.previous]));
  const comparisonMax = Math.max(1,total,prior);
  const delta = total-prior;
  const change = prior > 0 ? `${delta>0?"+":""}${(delta/prior*100).toFixed(1)}%` : "N/A";
  const changeTone = prior === 0 || delta === 0 ? "neutral" : delta > 0 ? "increase" : "decrease";
  const changeLabel = prior === 0 ? "No previous expenses" : delta > 0 ? "Spending increased" : delta < 0 ? "Spending decreased" : "No change";
  function changePeriod(p: Period) { setPeriod(p); setSelectedCategory(null); setCompareAnchor(shiftDay(periodBounds(anchor,p)[0],-1)); }
  return <section className="panel analysis-panel" id="expense-analysis">
    <div className="analysis-heading"><div><HelpDisclosure heading={<h2>Expense Comparison</h2>} title="Expense Comparison">
      Choose a currency and Weekly, Monthly or Yearly comparison. Select the dates for both periods.
      The bars compare their total spending. Spending Change measures the difference as a percentage of the comparison period; N/A means that period had no expenses.
    </HelpDisclosure><p>Compare your spending across two periods.</p></div><button hidden type="button" onClick={onClose}>Close analysis</button></div>
    <div className="analysis-filters">
      <label>Currency<select value={currency} onChange={e=>{setCurrency(e.target.value as Currency);setSelectedCategory(null);}}>{currencies.map(c=><option key={c}>{c}</option>)}</select></label>
      <label>Comparison<select value={period} onChange={e=>changePeriod(e.target.value as Period)}>{["Weekly","Monthly","Yearly"].map(p=><option key={p} value={p}>{p==="Weekly"?"Weekly":p==="Monthly"?"Monthly":"Yearly"}</option>)}</select></label>
      {periodPicker("Selected period",start,choosePeriod)}
      {periodPicker("Compare with",prevStart,setCompareAnchor)}
    </div>
    {!valid ? <p role="alert">Choose valid date ranges.</p> : <>
    <p className="analysis-muted">{labelPeriod(start)} · {currency} · Comparison: {labelPeriod(prevStart)}</p>
    <div className="analysis-stats">{[["Total Expenses",money(total)],["Top Spending Category",parts[0]?.name??"—"]].map(([label,value])=><div key={label}><small>{label}</small><strong>{value}</strong></div>)}</div>
    <p className="analysis-muted">Transactions in selected period: {rows.length} · All-time transactions (all currencies): {expenses.length}</p>
    <div className="analysis-grid"><div className="analysis-box"><HelpDisclosure heading={<h3>Spending by Category</h3>} title="Category breakdown">
      This chart shows the categories in the selected comparison period. Tap a category to see its transaction count.
    </HelpDisclosure>{parts.length ? <><div className="analysis-donut" role="img" aria-label="Spending by category; values listed below" style={{background:`conic-gradient(${gradient})`}}><span>{money(total)}</span></div><div className="analysis-legend">{parts.map(p=><button type="button" key={p.name} aria-pressed={selectedCategory===p.name} onClick={()=>setSelectedCategory(selectedCategory===p.name?null:p.name)}><i style={{background:p.color}}/><span>{p.name}</span><strong>{money(p.value)} · {(p.value/total*100).toFixed(1)}%</strong></button>)}</div>{selectedCategory && <p className="analysis-muted">{selectedCategory}: {rows.filter(e=>e.category===selectedCategory).length} transactions</p>}</> : <p className="empty">No expenses in this period.</p>}</div>
    <div className="analysis-box"><HelpDisclosure heading={<h3>Expense Comparison</h3>} title="Comparison results">
      The two bars show totals for the selected and comparison periods. Difference is the selected total minus the comparison total.
    </HelpDisclosure>{[["Selected period",total],["Comparison period",prior]].map(([label,value])=><div className="analysis-comparison" key={label}><span>{label}</span><strong>{money(Number(value))}</strong><div><i style={{width:`${Number(value)/comparisonMax*100}%`}}/></div></div>)}<p>Difference: <strong>{money(total-prior)}</strong></p><div className={`spending-change ${changeTone}`}><small>Spending Change</small><strong>{change}</strong><span>{changeLabel}</span></div></div></div>
    <div className="analysis-box analysis-trend"><HelpDisclosure heading={<h3>Spending Trends — Period Comparison</h3>} title="Spending trends">
      Compare corresponding days or months using the paired bars. Open View exact amounts to read the values.
    </HelpDisclosure><p className="analysis-muted">{monthly?"By month":period==="Weekly"?"By weekday":"By day of month"} · {currency}</p><div className="paired-legend"><span>● {labelPeriod(start)}</span><span>● {labelPeriod(prevStart)}</span></div><div className="paired-scroll"><div className="paired-chart" style={{minWidth:Math.max(280,trend.length*36)}}>{trend.map(t=><div className="paired-column" key={t.label}><div className="paired-bars"><i title={`${t.label}: ${money(t.current)}`} style={{height:`${t.current/max*100}%`}}/><i title={`${t.label}: ${money(t.previous)}`} style={{height:`${t.previous/max*100}%`}}/></div><small>{t.label}</small></div>)}</div></div><details><summary>View exact amounts</summary>{trend.map(t=><p className="analysis-muted" key={t.label}>{t.label}: {money(t.current)} / {money(t.previous)}</p>)}</details></div>
    </>}
  </section>;
}

function ExpenseEditor({ expense, uid }: { expense: Expense; uid: string }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(expense);
  const [amount, setAmount] = useState(String(expense.amount));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving || auth.currentUser?.uid !== uid) return;
    const value = Number(amount.trim().replace(",", "."));
    if (!Number.isFinite(value) || value <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(draft.date) || !currencies.includes(draft.currency) || !draft.category) {
      setError("Please enter a valid amount, currency, category and date.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await updateDoc(doc(db, "users", uid, "expenses", expense.id), {
        amount: value, currency: draft.currency, category: draft.category,
        description: draft.description.trim(), date: draft.date,
      });
      setEditing(false);
    } catch (err) {
      console.error(err);
      setError("Unable to update expense. Please try again.");
    } finally { setSaving(false); }
  }
  if (expense.sharedPocketId) {
    return <p className="shared-expense-label">Shared · {expense.sharedPocketName} · Your share. Edit in Pockets.</p>;
  }
  return editing ? <form className="category-editor full-expense-editor" onSubmit={save}>
    <label>Amount<input inputMode="decimal" value={amount} required disabled={saving} onChange={e => setAmount(e.target.value)} /></label>
    <label>Currency<select value={draft.currency} disabled={saving} onChange={e => setDraft({...draft, currency: e.target.value as Currency})}>
      {currencies.map(c => <option key={c}>{c}</option>)}
    </select></label>
    <label>Category<select value={draft.category} disabled={saving} onChange={e => setDraft({...draft, category: e.target.value})}>
      {!categories.includes(draft.category) && <option>{draft.category}</option>}
      {categories.map(c => <option key={c}>{c}</option>)}
    </select></label>
    <label>Description<input value={draft.description} disabled={saving} onChange={e => setDraft({...draft, description: e.target.value})} /></label>
    <label>Expense Date<input type="date" required value={draft.date} disabled={saving} onChange={e => setDraft({...draft, date: e.target.value})} /></label>
    <div className="category-editor-buttons">
      <button type="submit" disabled={saving}>{saving ? "Saving…" : "Save changes"}</button>
      <button type="button" disabled={saving} onClick={() => { setEditing(false); setError(""); }}>Cancel</button>
    </div>
    {error && <small role="alert">{error}</small>}
  </form> : <button type="button" className="edit-category-button" onClick={() => { setDraft(expense); setAmount(String(expense.amount)); setError(""); setEditing(true); }}>Edit</button>;
}

function SpendingCalendar({
  expenses, uid, onDelete
}: {
  expenses: Expense[];
  uid: string;
  onDelete: (id: string) => void;
}) {
  const [month, setMonth] = useState(getToday().slice(0, 7));
  const [selectedDay, setSelectedDay] = useState(getToday);
  const [dayOpen, setDayOpen] = useState(false);
  const [heatCurrency, setHeatCurrency] = useState<Currency>("RON");

  const year = Number(month.slice(0, 4));
  const monthNumber = Number(month.slice(5, 7));
  const first = new Date(Date.UTC(year, monthNumber - 1, 1));
  const offset = (first.getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();

  const monthRows = expenses.filter(e => e.date.startsWith(month));
  const totals = getTotals(monthRows);

  const dailyAmounts = Array.from({ length: days }, (_, i) => {
    const key = `${month}-${String(i + 1).padStart(2, "0")}`;
    return monthRows
      .filter(e => e.date === key && e.currency === heatCurrency)
      .reduce((sum, e) => sum + e.amount, 0);
  });

  const maximum = Math.max(0, ...dailyAmounts);
  const selectedRows = expenses.filter(e => e.date === selectedDay);
  const selectedTotals = getTotals(selectedRows);

  function chooseMonth(value: string) {
    if (!/^\d{4}-\d{2}$/.test(value)) return;
    setMonth(value);
    setSelectedDay(value === getToday().slice(0, 7)
      ? getToday() : `${value}-01`);
  }

  function moveMonth(direction: number) {
    const next = new Date(Date.UTC(year, monthNumber - 1 + direction, 1));
    chooseMonth(dateKey(next).slice(0, 7));
  }

  const monthLabel = first.toLocaleDateString("en-GB", {
    month: "long", year: "numeric", timeZone: "UTC"
  });

  const dayLabel = new Date(selectedDay + "T00:00:00Z")
    .toLocaleDateString("en-GB", {
      weekday: "long", day: "numeric", month: "long",
      year: "numeric", timeZone: "UTC"
    });

  return <section className="calendar-page">
    <div className="panel calendar-panel">
      <h2>Spending Calendar</h2>

      <div className="calendar-toolbar">
        <button type="button" aria-label="Previous month"
          onClick={() => moveMonth(-1)}>{"<"}</button>
        <strong>{monthLabel}</strong>
        <button type="button" aria-label="Next month"
          onClick={() => moveMonth(1)}>{">"}</button>
      </div>

      <div className="calendar-controls">
        <input type="month" aria-label="Select month"
          value={month} onChange={e => chooseMonth(e.target.value)} />
        <select aria-label="Calendar currency" value={heatCurrency}
          onChange={e => setHeatCurrency(e.target.value as Currency)}>
          <option value="RON">RON</option>
          <option value="EUR">EUR</option>
        </select>
      </div>

      <div className="calendar-grid">
        {["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].map(day =>
          <span className="calendar-weekday" key={day}>{day}</span>
        )}

        {Array.from({ length: offset }, (_, i) =>
          <span key={`blank-${i}`} />
        )}

        {dailyAmounts.map((value, i) => {
          const key = `${month}-${String(i + 1).padStart(2, "0")}`;
          const intensity = value === 0 || maximum === 0
            ? 0 : Math.round(12 + 76 * value / maximum);

          return <button type="button" key={key}
            className={`calendar-day ${selectedDay === key ? "selected" : ""} ${key === getToday() ? "current-day" : ""}`}
            aria-pressed={selectedDay === key}
            aria-label={`${key}: ${formatMoney(value, heatCurrency)}`}
            style={{
              background: `color-mix(in srgb, var(--accent) ${intensity}%, var(--bg-input))`,
              color: intensity > 55 ? "var(--bg-primary)" : "var(--text-primary)"
            }}
            onClick={() => setSelectedDay(key)}>
            <strong>{i + 1}</strong>
            {value > 0 && <small>{new Intl.NumberFormat("en-GB", {
              notation: "compact", maximumFractionDigits: 1
            }).format(value)}</small>}
          </button>;
        })}
      </div>

      <div className="heatmap-legend">
        <span>Less</span>
        {[0, 20, 40, 60, 88].map(level =>
          <i key={level} style={{
            background: `color-mix(in srgb, var(--accent) ${level}%, var(--bg-input))`
          }} />
        )}
        <span>More</span>
      </div>
    </div>

    <div className="panel calendar-summary">
      <h2>Monthly Spending</h2>
      <div className="currency-totals">
        <span>{formatMoney(totals.RON, "RON")}</span>
        <span>{formatMoney(totals.EUR, "EUR")}</span>
      </div>
      <p className="analysis-muted">{monthRows.length} transactions</p>
    </div>

    <div className="panel">
              <button type="button" className="day-toggle"
          aria-expanded={dayOpen}
          onClick={() => setDayOpen(v => !v)}>
          <strong>{dayLabel}</strong>
          <span>{dayOpen ? "Hide" : "Show"}</span>
        </button>
      <div className="currency-totals">
        <span>{formatMoney(selectedTotals.RON, "RON")}</span>
        <span>{formatMoney(selectedTotals.EUR, "EUR")}</span>
      </div>
      <p className="analysis-muted">{selectedRows.length} transactions</p>

      <div className="expense-list" hidden={!dayOpen}>
        {selectedRows.length === 0 &&
          <p className="empty">No expenses on this day.</p>}

        {selectedRows.map(expense =>
          <div className="expense-item" key={expense.id}>
            <div>
              <strong>{expense.category}</strong>
              <p>{expense.description || "No description"}</p>
              <ExpenseEditor expense={expense} uid={uid} />
            </div>
            <div className="expense-actions">
              <strong>{formatMoney(expense.amount, expense.currency)}</strong>
              {!expense.sharedPocketId && <button type="button" className="delete-button"
                onClick={() => onDelete(expense.id)}>Delete</button>}
            </div>
          </div>
        )}
      </div>
    </div>
  </section>;
}

const appShareUrl = "https://luanacorduneanu12345678-cyber.github.io/expense-tracker/";

function AdvancedSettings({
  expenses, ready, defaultCurrency, onCurrencyChange
}: {
  expenses: Expense[];
  ready: boolean;
  defaultCurrency: Currency;
  onCurrencyChange: (currency: Currency) => void;
}) {
  const [message, setMessage] = useState("");

  function downloadFile(content: string, type: string, extension: string) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `expense-tracker-${getToday()}.${extension}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMessage("Export completed.");
  }

  function exportJSON() {
    if (!ready) return;
    downloadFile(
      JSON.stringify({
        exportedAt: new Date().toISOString(),
        expenses
      }, null, 2),
      "application/json",
      "json"
    );
  }

  function exportCSV() {
    if (!ready) return;

    const escape = (value: string | number) => {
      let text = String(value);
      if (typeof value === "string" && /^[\s]*[=+\-@\t\r]/.test(text)) {
        text = "'" + text;
      }
      return `"${text.replace(/"/g, '""')}"`;
    };

    const rows = [
      ["Date", "Amount", "Currency", "Category", "Description", "ID", "Source", "Pocket"],
      ...[...expenses]
        .sort((a, b) => b.date.localeCompare(a.date))
        .map(e => [
          e.date, e.amount, e.currency,
          e.category, e.description, e.id, e.sharedPocketId ? "Shared - your share" : "Personal", e.sharedPocketName || ""
        ])
    ];

    downloadFile(
      "\uFEFF" + rows.map(row => row.map(escape).join(",")).join("\r\n"),
      "text/csv;charset=utf-8",
      "csv"
    );
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(appShareUrl);
      setMessage("App link copied.");
    } catch {
      window.prompt("Copy the app link:", appShareUrl);
    }
  }

  async function shareApp() {
    if (navigator.share) {
      try {
        await navigator.share({
          title: "Expense Tracker",
          text: "Track your daily expenses.",
          url: appShareUrl
        });
      } catch (error) {
        if (!(error instanceof Error && error.name === "AbortError")) {
          await copyLink();
        }
      }
    } else {
      await copyLink();
    }
  }

  async function shareInstagram() {
    await copyLink();
    setMessage("Paste the app link into an Instagram message or story link sticker.");
  }

  return <>
    <div className="settings-section">
      <h3>Currency</h3>
      <p>Your last selected currency is remembered automatically.</p>
      <select className="settings-select"
        aria-label="Currency"
        value={defaultCurrency}
        onChange={e => onCurrencyChange(e.target.value as Currency)}>
        <option value="RON">RON - Romanian Leu</option>
        <option value="EUR">EUR - Euro</option>
      </select>
    </div>

    <div className="settings-section">
      <h3>Export Expenses</h3>
      <p>Download all your recorded expenses.</p>
      <p>{ready ? `${expenses.length} transactions available` : "Expenses are not ready."}</p>

      <div className="settings-actions">
        <button className="redesign-button" type="button"
          disabled={!ready} onClick={exportCSV}>
          Export CSV
        </button>
        <button className="redesign-button" type="button"
          disabled={!ready} onClick={exportJSON}>
          Export JSON
        </button>
      </div>
    </div>

    <div className="settings-section">
      <h3>Share App</h3>
      <p>Share Expense Tracker with friends.</p>

      <button className="redesign-button" type="button"
        onClick={() => void shareApp()}>
        Share App
      </button>

      <div className="share-grid">
        <a className="redesign-button"
          href={`https://wa.me/?text=${encodeURIComponent("Expense Tracker: " + appShareUrl)}`}
          target="_blank" rel="noopener noreferrer">
          WhatsApp
        </a>

        <a className="redesign-button"
          href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(appShareUrl)}`}
          target="_blank" rel="noopener noreferrer">
          Facebook
        </a>

        <button className="redesign-button" type="button"
          onClick={() => void shareInstagram()}>
          Instagram
        </button>

        <button className="redesign-button" type="button"
          onClick={() => void copyLink()}>
          Copy Link
        </button>
      </div>

      {message && <p role="status" className="settings-message">
        {message}
      </p>}
    </div>
  </>;
}

function App() {
  const [page, setPage] = useState<"Home" | "Calendar" | "Pockets" | "Analytics" | "Settings">("Home");
  const [entryMode, setEntryMode] = useState<
    "closed" | "choose" | "manual" | "receipt" | "review"
  >("closed");

  useEffect(() => {
    if (page !== "Home") {
      setEntryMode("closed");
    }
  }, [page]);
const [todayOpen, setTodayOpen] = useState(false);

  const [saveNotificationsEnabled, setSaveNotificationsEnabled] =
    useState(() => localStorage.getItem("expense-save-notifications") !== "off");

  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  function changeSaveNotifications(enabled: boolean) {
    setSaveNotificationsEnabled(enabled);
    localStorage.setItem(
      "expense-save-notifications",
      enabled ? "on" : "off"
    );

    if (!enabled) {
      setSuccessNotice(null);
    }
  }

  useEffect(() => {
    if (!successNotice) return;

    const timer = window.setTimeout(() => {
      setSuccessNotice(null);
    }, 3000);

    return () => window.clearTimeout(timer);
  }, [successNotice]);

  useEffect(() => {
    let startX = 0;
    let startY = 0;
    let tracking = false;

    const pages = ["Home", "Calendar", "Pockets", "Analytics", "Settings"] as const;

    function start(event: TouchEvent) {
      tracking = false;
      if (event.touches.length !== 1) return;

      const target = event.target as Element | null;

      if (target?.closest("input, select, textarea, button, a, .paired-scroll, .category-editor")) return;

      startX = event.touches[0].clientX;
      startY = event.touches[0].clientY;
      tracking = true;
    }

    function end(event: TouchEvent) {
      if (!tracking || !event.changedTouches.length) return;
      tracking = false;

      const dx = event.changedTouches[0].clientX - startX;
      const dy = event.changedTouches[0].clientY - startY;

      if (Math.abs(dx) < 80 || Math.abs(dx) < Math.abs(dy) * 1.5) return;

      setPage(current => {
        const index = pages.indexOf(current);
        const next = index + (dx < 0 ? 1 : -1);
        return pages[Math.max(0, Math.min(pages.length - 1, next))];
      });

      setTodayOpen(false);
      window.scrollTo(0, 0);
    }

    function cancel() {
      tracking = false;
    }

    window.addEventListener("touchstart", start, { passive: true });
    window.addEventListener("touchend", end, { passive: true });
    window.addEventListener("touchcancel", cancel);

    return () => {
      window.removeEventListener("touchstart", start);
      window.removeEventListener("touchend", end);
      window.removeEventListener("touchcancel", cancel);
    };
  }, []);
const analysisOpen = page === "Analytics";
const setAnalysisOpen = (value: boolean | ((old: boolean) => boolean)) => {
  const next = typeof value === "function" ? value(analysisOpen) : value;
  setPage(next ? "Analytics" : "Home");
};
  // FIREBASE AUTHENTICATION
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [syncError, setSyncError] = useState("");
  const [expensesReady, setExpensesReady] = useState(false);

  async function emailLogin(register: boolean) {
    setAuthError("");
    try {
      if (register) {
        await createUserWithEmailAndPassword(auth, email.trim(), password);
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      }
      setPassword("");
    } catch (error) {
      console.error(error);
      setAuthError("Authentication failed. Check your email and password (at least 6 characters when registering).");
    }
  }

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setEntryMode("closed");
      setSuccessNotice(null);
      setPage(currentUser && readPocketInvite() ? "Pockets" : "Home");
      setTodayOpen(false);
      setAuthReady(true);
    });

    return () => unsubscribe();
  }, []);

  // THEME

  const [theme, setTheme] = useState<Theme>(() => {
    const saved = localStorage.getItem("expense-theme");

    if (
      saved === "blue" ||
      saved === "purple" ||
      saved === "green" ||
      saved === "black" ||
      saved === "white" ||
      saved === "pink" ||
      saved === "yellow" ||
      saved === "brown" ||
      saved === "orange" ||
      saved === "red"
    ) {
      return saved;
    }

    return "blue";
  });

  useEffect(() => {
    localStorage.setItem("expense-theme", theme);
  }, [theme]);

  // EXPENSES

  const [expenses, setExpenses] = useState<Expense[]>([]);
  const sharedData = useSharedPockets(user?.uid);
  const settlementAccountId = user?.uid || "";
  const [paymentNotice, setPaymentNotice] = useState<{account:string; message:string} | null>(null);
  const seenPayments = useRef<{account:string; initialized:boolean; statuses:Map<string,string>}>({
    account:"",initialized:false,statuses:new Map()
  });
  const pendingIncomingCount = sharedData.settlements.filter(item =>
    item.toId===settlementAccountId && item.status==="pending" &&
    sharedData.pockets.some(p=>p.id===item.pocketId && !p.archived && !p.memberLeftAt?.[settlementAccountId])
  ).length;

  useEffect(()=>{
    if(seenPayments.current.account!==settlementAccountId) {
      seenPayments.current={account:settlementAccountId,initialized:false,statuses:new Map()};
      setPaymentNotice(null);
    }
    if(!settlementAccountId || !sharedData.ready) return;
    const previous=seenPayments.current;
    const next=new Map<string,string>();
    const messages:string[]=[];
    for(const item of sharedData.settlements) {
      if(item.fromId!==settlementAccountId && item.toId!==settlementAccountId) continue;
      const key=item.pocketId+":"+item.id;
      const old=previous.statuses.get(key);
      next.set(key,item.status);
      if(!previous.initialized || old===item.status) continue;
      const amount=formatMoney(item.amountMinor/100,item.currency);
      if(item.toId===settlementAccountId && item.status==="pending" && !old)
        messages.push("Payment reported: "+amount+". Confirm in Pockets.");
      if(item.fromId===settlementAccountId && old==="pending" && item.status==="confirmed")
        messages.push("Payment confirmed: "+amount+". Balance updated.");
      if(item.fromId===settlementAccountId && old==="pending" && item.status==="rejected")
        messages.push("Payment rejected: "+amount+".");
    }
    seenPayments.current={account:settlementAccountId,initialized:true,statuses:next};
    if(messages.length) setPaymentNotice({account:settlementAccountId,message:messages.join(" ")});
  },[settlementAccountId,sharedData.ready,sharedData.settlements]);

  useEffect(()=>{
    if(!paymentNotice) return;
    const timer=window.setTimeout(()=>setPaymentNotice(null),6500);
    return ()=>window.clearTimeout(timer);
  },[paymentNotice]);
  const [analysisScope, setAnalysisScope] = useState<"All" | "Personal" | "Shared">("All");

  const sharedExpenses: Expense[] = user ? sharedData.rows.flatMap(row => {
    const minor = shareMinor(row, user.uid);
    const pocket = sharedData.pockets.find(item => item.id === row.pocketId);
    if (!minor || !pocket) return [];
    return [{
      id: "shared:" + row.pocketId + ":" + row.id,
      amount: minor / 100,
      currency: row.currency,
      category: row.category,
      description: row.description,
      date: row.date,
      sharedPocketId: row.pocketId,
      sharedPocketName: pocket.name,
    }];
  }) : [];

  const allExpenses = [...expenses, ...sharedExpenses];
  const analysisExpenses = analysisScope === "Personal" ? expenses
    : analysisScope === "Shared" ? sharedExpenses : allExpenses;

  // Nu amestecăm datele între conturi. Firestore este sursa de adevăr.
  useEffect(() => {
    setExpenses([]);
    setExpensesReady(false);
    setSyncError("");
    if (!user) return;

    const expenseCollection = collection(db, "users", user.uid, "expenses");
    const unsubscribe = onSnapshot(
      expenseCollection,
      (snapshot) => {
        const next: Expense[] = snapshot.docs.flatMap((entry) => {
          const item = entry.data();
          if (
            typeof item.amount !== "number" || !Number.isFinite(item.amount) || item.amount <= 0 ||
            typeof item.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(item.date)
          ) return [];
          return [{
            id: entry.id,
            amount: item.amount,
            currency: item.currency === "EUR" ? "EUR" : "RON",
            category: typeof item.category === "string" ? item.category : "Other",
            description: typeof item.description === "string" ? item.description : "",
            date: item.date,
          }];
        });
        setExpenses(next);
        setExpensesReady(true);
        setSyncError("");
      },
      (error) => {
        console.error("Firestore:", error);
        setSyncError("Unable to load expenses. Check your connection and Firestore rules.");
        setExpensesReady(false);
      }
    );
    return () => unsubscribe();
  }, [user]);

  // FORM

  const [amount, setAmount] = useState("");
  const [defaultCurrency, setDefaultCurrency] = useState<Currency>(() =>
    localStorage.getItem("expense-default-currency") === "EUR" ? "EUR" : "RON"
  );
  const [currency, setCurrency] = useState<Currency>(defaultCurrency);

  useEffect(() => {
    localStorage.setItem("expense-default-currency", currency);
    setDefaultCurrency(currency);
  }, [currency]);

  function changeDefaultCurrency(value: Currency) {
    setDefaultCurrency(value);
    setCurrency(value);
    localStorage.setItem("expense-default-currency", value);
  }
  const [category, setCategory] = useState(categories[0]);
  const [description, setDescription] = useState("");
  const [date, setDate] = useState(getToday());

  const [selectedMonth, setSelectedMonth] = useState(
    getToday().slice(0, 7)
  );

  // ADD EXPENSE

  async function addExpense(e: FormEvent<HTMLFormElement>) {
    if (!user || !expensesReady) return;
    e.preventDefault();

    const normalizedAmount = amount.trim().replace(",", ".");
    const value = Number(normalizedAmount);

    if (
      normalizedAmount === "" ||
      !Number.isFinite(value) ||
      value <= 0 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date)
    ) {
      alert("Please enter a valid amount and date.");
      return;
    }

    const newExpense: Expense = {
      id: crypto.randomUUID(),
      amount: value,
      currency,
      category,
      description: description.trim(),
      date,
    };

    try {
      await setDoc(doc(db, "users", user.uid, "expenses", newExpense.id), newExpense);
    } catch (error) {
      console.error(error);
      alert("Unable to save the expense. Please try again.");
      return;
    }

    if (saveNotificationsEnabled && auth.currentUser?.uid === user.uid) {
      setSuccessNotice(newExpense.id);
    }

    setAmount("");
    setDescription("");
    setDate(getToday());
    setSelectedMonth(date.slice(0, 7));
    setEntryMode("closed");
  }

  // DELETE EXPENSE

  async function deleteExpense(id: string) {
    if (!user || !expensesReady || id.startsWith("shared:")) return;
    const confirmed = window.confirm(
      "Are you sure you want to delete this expense?"
    );

    if (!confirmed) return;

    try {
      await deleteDoc(doc(db, "users", user.uid, "expenses", id));
    } catch (error) {
      console.error(error);
      alert("Unable to delete the expense. Please try again.");
    }
  }

  // DATE FILTERS

  const today = getToday();
  const currentMonth = today.slice(0, 7);
  const currentYear = today.slice(0, 4);

  const todayExpenses = allExpenses.filter(
    (expense) => expense.date === today
  );

  const monthExpenses = allExpenses.filter((expense) =>
    expense.date.startsWith(currentMonth)
  );

  const yearExpenses = allExpenses.filter((expense) =>
    expense.date.startsWith(currentYear)
  );

  const filteredExpenses = allExpenses
    .filter((expense) => expense.date.startsWith(selectedMonth))
    .sort((a, b) => b.date.localeCompare(a.date));

  // TOTALS

  const todayTotals = getTotals(todayExpenses);
  const monthTotals = getTotals(monthExpenses);
  const yearTotals = getTotals(yearExpenses);
  const selectedMonthTotals = getTotals(filteredExpenses);

  function renderTotals(totals: Record<Currency, number>) {
    return (
      <div className="currency-totals">
        <span>{formatMoney(totals.RON, "RON")}</span>
        <span>{formatMoney(totals.EUR, "EUR")}</span>
      </div>
    );
  }

  const themeControl = (
    <div className="theme-control">
          <label htmlFor="theme">Theme</label>

          <select
            id="theme"
            value={theme}
            onChange={(e) =>
              setTheme(e.target.value as Theme)
            }
          >
            {themes.map((item) => (
              <option key={item} value={item}>
                {item.charAt(0).toUpperCase() + item.slice(1)}
              </option>
            ))}
          </select>
        </div>
  );

  return (
    <div className={`app theme-${theme} ${!user ? "login-page" : ""}`}>

      {/* HEADER */}

      <header className="header">
        {user && page !== "Settings"
          ? <PageHelp key={page} page={page} />
          : <h1>Expense Tracker</h1>}
        <div className="auth-control" hidden={!!user}>
          {!authReady ? (
            <span>Checking authentication...</span>
          ) : user ? (
            <>
              <span>{user.displayName || user.email}</span>
              <button type="button" onClick={() => signOut(auth)}>Sign out</button>
            </>
          ) : (
            <div className="login-card">
              <p className="login-description">Sign in to view and save your expenses.</p>
              <div className="login-top-row">
              <button className="google-button" type="button" onClick={async () => {
                setAuthError("");
                try { await signInWithPopup(auth, new GoogleAuthProvider()); }
                catch (error) { console.error(error); setAuthError("Google sign-in failed. Check authorized domains in Firebase."); }
              }}>Sign in with Google</button>
              {themeControl}
              </div>
              <div className="login-divider">or</div>
              <h2>Sign in with email</h2>
              <div className="login-email-row">
              <input type="email" aria-label="Email" placeholder="Email address" value={email}
                onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
              <input type="password" aria-label="Password" placeholder="Password" value={password}
                onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
              <button className="login-button" type="button" onClick={() => void emailLogin(false)}>Sign in</button>
              </div>
              <p className="register-text">Don’t have an account?</p>
              <button className="register-button" type="button" onClick={() => void emailLogin(true)}>Create account</button>
            </div>
          )}
          {authError && <p role="alert">{authError}</p>}
        </div>
        {!authReady && themeControl}
      </header>

      <main>
        {user && pendingIncomingCount>0 && (
          <button type="button" className="pocket-payment-alert" onClick={()=>setPage("Pockets")}>
            {pendingIncomingCount===1 ? "1 payment awaiting your confirmation" : pendingIncomingCount+" payments awaiting your confirmation"}
            <span>View Pockets</span>
          </button>
        )}
        {user && sharedData.error && <p className="pocket-notice" role="alert">{sharedData.error}</p>}
        {user && !sharedData.ready && !sharedData.error && <p role="status" className="pocket-caption">Loading shared expenses...</p>}
        {user && !expensesReady && !syncError && <p role="status">Loading expenses...</p>}
        {syncError && <p role="alert">{syncError}</p>}

        {/* DASHBOARD */}

        {user && expensesReady && <>
        <section className="dashboard" hidden>

          <div className="stat-card">
            <p>Today's Expenses</p>
            {renderTotals(todayTotals)}
          </div>

          <div className="stat-card">
            <p>Monthly Expenses</p>
            {renderTotals(monthTotals)}
          </div>

          <div className="stat-card">
            <p>Yearly Expenses</p>
            {renderTotals(yearTotals)}
          </div>

          <button type="button" className="stat-card analysis-launch" aria-expanded={analysisOpen} onClick={() => setAnalysisOpen(v => !v)}>
            <p>Explore your spending</p>
            <h2>Expense Analysis</h2>
            <span>{analysisOpen ? "Hide analysis ↑" : "View analysis →"}</span>
          </button>

        </section>

                {analysisOpen && <div className="analytics-page">
          <div className="panel shared-analysis-filter">
            <HelpDisclosure heading={<label htmlFor="analysis-scope">Expenses</label>} title="Expenses filter">
              All Expenses includes your personal expenses and your individual shares from pockets.
              Personal excludes shared expenses. Shared - Your Share shows only your portion of pocket expenses, not the total paid by the group.
            </HelpDisclosure>
            <select id="analysis-scope" value={analysisScope}
              onChange={e => setAnalysisScope(e.target.value as "All" | "Personal" | "Shared")}>
              <option value="All">All Expenses</option>
              <option value="Personal">Personal</option>
              <option value="Shared">Shared - Your Share</option>
            </select>
          </div>
          <CategoryAnalysis expenses={analysisExpenses} />
          <ExpenseAnalysis key={user.uid} expenses={analysisExpenses}
            onClose={() => setAnalysisOpen(false)} />
        </div>}

        {/* MAIN CONTENT */}

        <section className="content-grid redesign-content" hidden={page !== "Home"}>

          {/* ADD EXPENSE */}

          <div className="expense-entry" hidden={page !== "Home"}>

            <button
              type="button"
              className="expense-entry-toggle"
              aria-expanded={entryMode !== "closed"}
              aria-controls="expense-entry-menu"
              onClick={() =>
                setEntryMode(
                  entryMode === "closed" ? "choose" : "closed"
                )
              }
            >
              <span>
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  aria-hidden="true"
                >
                  <path d="M12 5v14M5 12h14" />
                </svg>

                Add Expense
              </span>

              <svg
                className={
                  entryMode !== "closed"
                    ? "entry-chevron expanded"
                    : "entry-chevron"
                }
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                aria-hidden="true"
              >
                <path d="m6 9 6 6 6-6" />
              </svg>
            </button>

            {entryMode !== "closed" && (
              <div
                className="panel expense-entry-panel"
                id="expense-entry-menu"
              >

                {entryMode === "choose" ? (
                  <div className="expense-methods">

                    <button
                      type="button"
                      className="expense-method"
                      onClick={() => setEntryMode("manual")}
                    >
                      Manual Entry
                    </button>

                    <button
                      type="button"
                      className="expense-method"
                      onClick={() => setEntryMode("receipt")}
                    >
                      With Receipt
                    </button>

                  </div>
                ) : (
                  <>

                    <div className="expense-entry-heading">

                      <h2>
                        {entryMode === "receipt"
                          ? "Add Receipt"
                          : entryMode === "review"
                          ? "Review Expense"
                          : "Manual Entry"}
                      </h2>

                      <button
                        type="button"
                        className="entry-back"
                        onClick={() => setEntryMode("choose")}
                      >
                        Back
                      </button>

                    </div>

                    {entryMode === "receipt" && page === "Home" && (
                      <ReceiptScanner
                        key={user.uid}
                        onApply={receipt => {
                          if (receipt.amount) {
                            setAmount(receipt.amount);
                          }

                          if (receipt.date) {
                            setDate(receipt.date);
                          }

                          if (receipt.currency) {
                            setCurrency(receipt.currency);
                          }

                          setDescription(receipt.merchant);

                          setEntryMode("review");
                        }}
                      />
                    )}

                    {entryMode === "review" && (
                      <p className="entry-review-note">
                        Check the amount, currency, category
                        and date before saving.
                      </p>
                    )}

                    {(entryMode === "manual" ||
                      entryMode === "review") && (
                      <form onSubmit={addExpense}>

              <label htmlFor="amount">Amount</label>

              <input
                id="amount"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
              />

              <label htmlFor="currency">Currency</label>

              <select
                id="currency"
                value={currency}
                onChange={(e) =>
                  setCurrency(e.target.value as Currency)
                }
              >
                {currencies.map((item) => (
                  <option key={item} value={item}>
                    {item === "RON"
                      ? "RON - Romanian Leu"
                      : "EUR - Euro"}
                  </option>
                ))}
              </select>

              <label htmlFor="category">Category</label>

              <select
                id="category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                {categories.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>

              <label htmlFor="description">Description</label>

              <input
                id="description"
                type="text"
                autoComplete="off"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />

              <label htmlFor="date">Expense Date</label>

              <input
                id="date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
              />

              <button className="add-button" type="submit">
                + Save Expense
              </button>

            </form>
                    )}

                  </>
                )}

              </div>
            )}

          </div>

          {/* EXPENSE HISTORY */}

          <div className="panel" hidden={page !== "Calendar"}>

            <div className="history-header">
              <h2>Expense History</h2>

              <input
                type="month"
                aria-label="Select Month"
                value={selectedMonth}
                onChange={(e) =>
                  setSelectedMonth(e.target.value)
                }
              />
            </div>

            <div className="month-total">
              <span>Selected Month Total:</span>
              {renderTotals(selectedMonthTotals)}
            </div>

            {filteredExpenses.length === 0 ? (
              <p className="empty">
                No expenses recorded for this month.
              </p>
            ) : (
              <div className="expense-list">
                {filteredExpenses.map((expense) => (
                  <div
                    className="expense-item"
                    key={`${user.uid}:${expense.id}`}
                  >
                    <div>
                      <strong>{expense.category}</strong>

                      <p>
                        {expense.description || "No description"}
                      </p>

                      <small>{expense.date}</small>
                      <ExpenseEditor expense={expense} uid={user.uid} />
                    </div>

                    <div className="expense-actions">
                      <strong>
                        {formatMoney(
                          expense.amount,
                          expense.currency
                        )}
                      </strong>

                      {!expense.sharedPocketId && <button
                        type="button"
                        className="delete-button"
                        onClick={() => deleteExpense(expense.id)}
                      >
                        Delete
                      </button>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

        </section>
        </>}
                      {user && expensesReady && page === "Calendar" && (
          <SpendingCalendar
            key={user.uid}
            expenses={allExpenses}
            uid={user.uid}
            onDelete={deleteExpense}
          />
        )}

        {user && expensesReady && page === "Home" && (
          <section className="panel today-panel">
            <h2>Today's Spending</h2>
            {renderTotals(todayTotals)}
            <button className="redesign-button" type="button"
              aria-expanded={todayOpen}
              onClick={() => setTodayOpen(!todayOpen)}>
              Today's Transactions ({todayExpenses.length})
              {todayOpen ? " - Hide" : " - Show"}
            </button>
            {todayOpen && <div className="expense-list">
              {todayExpenses.length === 0 && <p className="empty">No expenses today.</p>}
              {todayExpenses.map(expense => (
                <div className="expense-item" key={expense.id}>
                  <div>
                    <strong>{expense.category}</strong>
                    <p>{expense.description || "No description"}</p>
                    <ExpenseEditor expense={expense} uid={user.uid} />
                  </div>
                  <div className="expense-actions">
                    <strong>{formatMoney(expense.amount, expense.currency)}</strong>
                    {!expense.sharedPocketId && <button className="delete-button" type="button"
                      onClick={() => deleteExpense(expense.id)}>Delete</button>}
                  </div>
                </div>
              ))}
            </div>}
          </section>
        )}

        {user && page === "Pockets" && (
          <Pockets key={user.uid} user={user} sharedData={sharedData}
            defaultCurrency={defaultCurrency}
            onSaved={id => {
              if (saveNotificationsEnabled && auth.currentUser?.uid === user.uid) setSuccessNotice(id);
            }} />
        )}

        {user && page === "Settings" && (
          <section className="panel settings-panel">
            <h2>Settings</h2>
            <div className="settings-section account-section">

              <h3>Account</h3>

              <div className="account-row">

                <div className="account-details">
                  <p>{user.displayName || "Name not provided"}</p>
                  <p>{user.email}</p>
                </div>

                <button className="redesign-button account-signout" type="button"
                onClick={async () => {
                  await signOut(auth);
                  setPage("Home");
                  setTodayOpen(false);
                }}>Sign Out</button>

              </div>

            </div>
            <div className="settings-section">
              <h3>Appearance</h3>
              {themeControl}
            </div>
            <div className="settings-section">
              <h3>Notifications</h3>

              <label className="save-notification-toggle">
                <span>
                  <strong>Expense saved confirmation</strong>
                  <small>Show a message after saving an expense.</small>
                </span>

                <span className="notification-switch-control">
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label="Expense saved confirmation"
                    checked={saveNotificationsEnabled}
                    onChange={e => changeSaveNotifications(e.target.checked)}
                  />
                  <span>{saveNotificationsEnabled ? "On" : "Off"}</span>
                </span>
              </label>
            </div>

            <AdvancedSettings
              expenses={allExpenses}
              ready={expensesReady && !syncError && sharedData.ready}
              defaultCurrency={defaultCurrency}
              onCurrencyChange={changeDefaultCurrency}
            />
            
          </section>
        )}
      </main>

      {user && (
        <nav className="bottom-navigation" aria-label="Main navigation">
          {(["Home", "Calendar", "Pockets", "Analytics", "Settings"] as const).map(item => (
            <button key={item} type="button"
              className={page === item ? "active" : ""}
              aria-current={page === item ? "page" : undefined}
              onClick={() => {
                setPage(item);
                setTodayOpen(false);
                window.scrollTo(0, 0);
              }}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"
                aria-hidden="true">
                {item === "Home" && <path d="M3 10L12 3L21 10V21H15V14H9V21H3Z" />}
                {item === "Calendar" && <>
                  <rect x="3" y="5" width="18" height="16" rx="2" />
                  <path d="M7 3V7M17 3V7M3 10H21M7 14H9M12 14H14M17 14H19M7 18H9M12 18H14" />
                </>}
                {item === "Pockets" && <>
                  <rect x="3" y="6" width="18" height="14" rx="3"/>
                  <path d="M5 6l12-3 1 3M21 11h-5a2 2 0 0 0 0 4h5"/>
                </>}
                {item === "Analytics" && <path d="M3 3V21H21M7 17V12M12 17V7M17 17V4" />}
                {item === "Settings" && <>
                  <circle cx="12" cy="12" r="3" />
                  <path d="M12 2V5M12 19V22M2 12H5M19 12H22M5 5L7 7M17 17L19 19M5 19L7 17M17 7L19 5" />
                  <circle cx="12" cy="12" r="7" />
                </>}
              </svg>
              <span>{item}</span>
            </button>
          ))}
        </nav>
      )}

      <div className="save-toast-region"
        role="status"
        aria-live="polite"
        aria-atomic="true">

        {user && paymentNotice && paymentNotice.account===user.uid && (
          <div className="save-toast pocket-payment-toast">
            <span>{paymentNotice.message}</span>
          </div>
        )}
        {user && !paymentNotice && saveNotificationsEnabled && successNotice && (
          <div className="save-toast" key={successNotice}>
            <svg viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M8 12l3 3 5-6" />
            </svg>

            <span>Expense saved successfully</span>
          </div>
        )}
      </div>

      <footer hidden={!!user}>
        Expense Tracker • Version 1.4.5 • Multi-Currency
      </footer>

    </div>
  );
}

export default App;