import { useId, useState, type ReactNode } from "react";

export default function HelpDisclosure({ heading, title, children }: {
  heading: ReactNode;
  title: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return <div className="help-disclosure">
    <div className="help-heading-row">
      {heading}
      <button type="button" className="help-question-button"
        aria-label={`Help: ${title}`}
        aria-expanded={open} aria-controls={id}
        onClick={() => setOpen(value => !value)}>?</button>
    </div>
    <div id={id} className="help-explanation" hidden={!open}>
      {children}
    </div>
  </div>;
}

const pageHelp = {
  Home: [
    ["Add Expense", "Choose Manual Entry to enter the amount, currency, category, description and date. Choose With Receipt to take or upload a photo, then review the detected details before saving."],
    ["Today's Spending", "See today's totals in RON and EUR. Open Today's Transactions to review, edit or delete personal expenses. Shared expenses can be edited in their pocket when you have permission."]
  ],
  Calendar: [
    ["Spending Calendar", "Use the arrows or month selector to browse previous months. Select RON or EUR to change the calendar's heatmap. More intense color means higher spending relative to other days in that month."],
    ["Monthly Spending", "See separate totals for RON and EUR for the selected month."],
    ["Daily Transactions", "Tap a date to view its totals. Open or close its transaction list to review expenses."]
  ],
  Pockets: [
    ["Shared Pockets", "Create a new group. To invite members, open My Pockets, then Members inside the group you own, and select Add Member."],
    ["Join a Pocket", "Open an invitation link, scan its QR code using your device camera, or paste the invitation code."],
    ["My Pockets", "Open an active pocket to add expenses, select who paid and who shares the cost, open Settle Up to view your own payments by person and, in new expense-based pockets, by individual expense. Owners can invite members in Members using a single-use QR code or link valid for 24 hours. Your share is included in personal spending automatically."],
    ["Archived Pockets", "Archived groups and groups you have left appear here. Archived groups are read-only; owners can restore them. Former members keep access to earlier records, not new expenses. Owners can permanently delete a pocket, removing its shared expenses and their shares from everyone’s statistics."]
  ],
  Analytics: [
    ["Expenses", "Choose All Expenses, Personal, or Shared - Your Share. This filter applies to both charts and comparisons."],
    ["Spending by Category", "Choose a currency and a week, month or year to see the categories where you spend the most."],
    ["Expense Comparison", "Choose a currency and two periods of the same type. Compare their totals, percentage change and spending trends."]
  ]
} as const;

export function PageHelp({ page }: { page: keyof typeof pageHelp }) {
  return <HelpDisclosure heading={<h1>Expense Tracker</h1>} title={page}>
    <strong className="help-page-title">{page} — How to use</strong>
    <dl>{pageHelp[page].map(([label, explanation]) =>
      <div key={label}><dt>{label}</dt><dd>{explanation}</dd></div>
    )}</dl>
  </HelpDisclosure>;
}