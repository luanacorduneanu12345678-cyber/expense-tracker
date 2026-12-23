import { useState, type FormEvent } from "react";
import type { User } from "firebase/auth";

import {
  collection,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  getDocFromServer,
  getDocsFromServer,
  query,
  where,
  limit,
  serverTimestamp,
  Timestamp,
  arrayUnion,
  writeBatch,
  FieldPath,
} from "firebase/firestore";

import { QRCodeCanvas } from "qrcode.react";
import { db } from "./firebase";

import { activeMembers, shareMinor, expenseObligations, pocketSettlementMode, type Pocket, type SharedCurrency } from "./sharedExpenses";
import type { useSharedPockets } from "./useSharedPockets";
import SharedPocketExpenses from "./SharedPocketExpenses";

type Invitation = {
  code: string;
  url: string;
  pocketId: string;
};

const APP_URL =
  "https://luanacorduneanu12345678-cyber.github.io/expense-tracker/";

export function readPocketInvite() {
  const match = window.location.hash.match(
    /^#join=([a-f0-9]{32})$/i
  );

  return match ? match[1].toLowerCase() : "";
}

function parseInvitation(value: string) {
  const trimmed = value.trim();

  if (/^[a-f0-9]{32}$/i.test(trimmed)) {
    return trimmed.toLowerCase();
  }

  try {
    const url = new URL(trimmed);

    if (url.origin !== new URL(APP_URL).origin &&
        url.origin !== window.location.origin) {
      return "";
    }

    const match = url.hash.match(/^#join=([a-f0-9]{32})$/i);

    return match ? match[1].toLowerCase() : "";
  } catch {
    return "";
  }
}

export default function Pockets({ user, sharedData, defaultCurrency, onSaved }: {
  user: User;
  sharedData: ReturnType<typeof useSharedPockets>;
  defaultCurrency: SharedCurrency;
  onSaved: (id: string) => void;
}) {
  const pockets = sharedData.pockets;
  const loading = !sharedData.pocketsReady;
  const [name, setName] = useState("");
  const [joinCode, setJoinCode] = useState(readPocketInvite);
  const [invitations, setInvitations] = useState<Record<string, Invitation>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const memberName = (
    user.displayName ||
    user.email?.split("@")[0] ||
    "Member"
  ).trim().slice(0, 80) || "Member";

  async function perform(task: () => Promise<void>) {
    if (busy) return;

    setBusy(true);
    setError("");
    setMessage("");

    try {
      await task();
    } catch (err) {
      console.error(err);
      setError(
        "Unable to complete this action. Check the invitation and your connection."
      );
    } finally {
      setBusy(false);
    }
  }

  async function createPocket(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();

    const cleanName = name.trim();
    if (!cleanName) return;

    await perform(async () => {
      const ref = doc(collection(db, "pockets"));

      await setDoc(ref, {
        name: cleanName,
        ownerId: user.uid,
        memberIds: [user.uid],
        memberNames: {
          [user.uid]: memberName,
        },
        createdAt: serverTimestamp(),
        archived: false,
        lastInviteCode: "",
      });

      setName("");
      setMessage("Pocket created successfully.");
    });
  }

  function forgetInvitation(pocketId: string) {
    setInvitations(previous => {
      const next = {...previous};
      delete next[pocketId];
      return next;
    });
  }

  async function inviteMember(pocket: Pocket) {
    if (busy || pocket.ownerId !== user.uid || pocket.archived || pocket.deleting || pocket.memberIds.length >= 20) return;
    const previous = invitations[pocket.id];
    if (previous && !window.confirm("Generate a new invitation? The previous code for this pocket will be revoked.")) return;
    await perform(async () => {
      const code = crypto.randomUUID().replace(/-/g, "");
      const batch = writeBatch(db);
      if (previous) batch.delete(doc(db, "pocketInvites", previous.code));
      batch.set(doc(db, "pocketInvites", code), {
        pocketId: pocket.id,
        ownerId: user.uid,
        expiresAt: Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000),
        claimedBy: "",
      });
      await batch.commit();
      setInvitations(old => ({...old, [pocket.id]: {
        code, pocketId:pocket.id, url:`${APP_URL}#join=${code}`
      }}));
    });
  }

  async function joinPocket(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();

    const code = parseInvitation(joinCode);

    if (!code) {
      setError("Enter a valid invitation link or code.");
      return;
    }

    await perform(async () => {
      const inviteRef = doc(db, "pocketInvites", code);
      const invite = await getDocFromServer(inviteRef);

      if (!invite.exists()) {
        throw new Error("Invitation unavailable.");
      }

      const data = invite.data();

      if (
        data.claimedBy !== "" ||
        data.expiresAt.toMillis() <= Date.now()
      ) {
        throw new Error("Invalid or expired invitation.");
      }

      const batch = writeBatch(db);
      const pocketRef = doc(db, "pockets", data.pocketId);

      batch.update(
        pocketRef,
        "memberIds", arrayUnion(user.uid),
        new FieldPath("memberNames", user.uid), memberName,
        "lastInviteCode", code
      );

      batch.update(inviteRef, {
        claimedBy: user.uid,
      });

      await batch.commit();

      if (readPocketInvite() === code) {
        window.history.replaceState(
          null,
          "",
          window.location.pathname + window.location.search
        );
      }

      setJoinCode("");
      setMessage("You have joined the pocket successfully.");
    });
  }

  async function archivePocket(pocket: Pocket) {
    await perform(async () => {
      await updateDoc(doc(db, "pockets", pocket.id), {
        archived: !pocket.archived,
      });

      setMessage(
        pocket.archived ? "Pocket restored." : "Pocket archived."
      );
    });
  }

  async function leaveMember(pocket: Pocket, target: string) {
    if (!sharedData.ready || pocket.archived || target === pocket.ownerId ||
        !activeMembers(pocket).includes(target) ||
        (target !== user.uid && pocket.ownerId !== user.uid)) return;
    const rows = sharedData.rows.filter(row => row.pocketId === pocket.id);
    const payments = sharedData.settlements.filter(row => row.pocketId === pocket.id);
    const currencies: SharedCurrency[] = ["RON","EUR"];
    const hasBalance = currencies.some(currency => {
      const expenseBalance = rows.filter(row => row.currency === currency).reduce((sum,row) =>
        sum + (row.payerId === target ? row.amountMinor : 0) - shareMinor(row,target),0);
      const paidBalance = payments.filter(row=>row.currency===currency && row.status==="confirmed").reduce((sum,row)=>
        sum + (row.fromId===target?row.amountMinor:0) - (row.toId===target?row.amountMinor:0),0);
      return expenseBalance + paidBalance !== 0;
    });
    const hasUnsettledExpenses = pocketSettlementMode(pocket,payments)==="expense" &&
      expenseObligations(rows,payments).some(item=>(item.fromId===target || item.toId===target) &&
        (item.remainingMinor>0 || item.overpaidMinor>0));
    if (hasBalance || hasUnsettledExpenses || payments.some(row=>row.status==="pending" && (row.fromId===target || row.toId===target))) {
      setError("Resolve outstanding balances and pending reimbursements first.");
      return;
    }
    if (!window.confirm(target===user.uid ? "Leave this pocket? Your previous expenses will remain in your history. You cannot rejoin this pocket." : "Remove this member? Their previous expenses will remain in their history.")) return;
    await perform(async()=>{
      await updateDoc(doc(db,"pockets",pocket.id),
        new FieldPath("memberLeftAt",target),serverTimestamp(),
        "lastLeftMemberId",target);
      setMessage(target===user.uid ? "Pocket left." : "Member removed.");
    });
  }

  async function deletePocket(pocket: Pocket) {
    if (busy || pocket.ownerId !== user.uid) return;
    if (!pocket.deleting) {
      const confirmed = window.prompt(
        'Permanently delete "' + pocket.name + '"? All shared expenses, reimbursements and individual shares in members’ statistics will be removed. This cannot be undone. Personal expenses outside this pocket will remain. Type DELETE to confirm.'
      );
      if (confirmed !== "DELETE") return;
    } else if (!window.confirm("Continue permanently deleting this pocket?")) return;

    setBusy(true);
    setError("");
    setMessage("");
    try {
      const ref = doc(db, "pockets", pocket.id);
      const current = await getDocFromServer(ref);
      if (!current.exists()) {
        setMessage("Pocket already deleted.");
        return;
      }
      if (current.data().ownerId !== user.uid) throw new Error("Not pocket owner.");
      // First lock the pocket against new expenses, edits, invitations and joins.
      if (current.data().deleting !== true) {
        await updateDoc(ref, { archived: true, deleting: true });
      }
      forgetInvitation(pocket.id);

      // Delete child documents before deleting their parent.
      for (const kind of ["expenses", "settlements"] as const) {
        while (true) {
          const snapshot = await getDocsFromServer(
            query(collection(db, "pockets", pocket.id, kind), limit(10))
          );
          if (snapshot.empty) break;
          const batch = writeBatch(db);
          snapshot.docs.forEach(item => batch.delete(item.ref));
          await batch.commit();
        }
      }

      // Invitations are stored separately and only their owner can list them.
      while (true) {
        const snapshot = await getDocsFromServer(query(
          collection(db, "pocketInvites"),
          where("ownerId", "==", user.uid),
          where("pocketId", "==", pocket.id),
          limit(100)
        ));
        if (snapshot.empty) break;
        const batch = writeBatch(db);
        snapshot.docs.forEach(item => batch.delete(item.ref));
        await batch.commit();
      }

      // A minimal permanent marker prevents re-creation of this pocket ID.
      const finalBatch = writeBatch(db);
      finalBatch.set(doc(db, "deletedPocketIds", pocket.id), { deletedAt: serverTimestamp() });
      finalBatch.delete(ref);
      await finalBatch.commit();
      setMessage("Pocket permanently deleted.");
    } catch (err) {
      console.error(err);
      setError("Deletion could not finish. Check your connection and permissions. If the pocket is marked as deleting, open Archived Pockets and choose Finish Deletion.");
    } finally {
      setBusy(false);
    }
  }

  async function copyInvitation(invitation: Invitation) {

    try {
      await navigator.clipboard.writeText(invitation.url);
      setMessage("Invitation link copied.");
    } catch {
      setMessage("Select and copy the invitation link manually.");
    }
  }

  async function revokeInvitation(invitation: Invitation) {
    await perform(async () => {
      await deleteDoc(doc(db, "pocketInvites", invitation.code));
      forgetInvitation(invitation.pocketId);
      setMessage("Invitation revoked.");
    });
  }

  const activePockets = pockets.filter(
    pocket => !pocket.archived && !pocket.memberLeftAt?.[user.uid]
  );

  const archivedPockets = pockets.filter(
    pocket => pocket.archived || Boolean(pocket.memberLeftAt?.[user.uid])
  );

  function renderPocketList(items: Pocket[]) {
    if (loading) {
      return <p className="pocket-caption">Loading pockets...</p>;
    }

    if (!items.length) {
      return <p className="empty">No pockets yet.</p>;
    }

    return (
      <div className="pocket-accordion-list">

        {items.map(pocket => {
          const invitation = invitations[pocket.id];
          return (

          <div className="pocket-list-card" key={pocket.id}>

            <div className="pocket-list-heading">
              <strong>{pocket.name}</strong>

              <span className="pocket-caption">
                {pocket.ownerId === user.uid ? "Owner" : pocket.memberLeftAt?.[user.uid] ? "Former Member" : "Member"}
              </span>
            </div>

            <p className="pocket-caption">
              {activeMembers(pocket).length} active members
            </p>
            {!pocket.archived && sharedData.settlements.some(item=>item.pocketId===pocket.id && item.toId===user.uid && item.status==="pending") &&
              <p className="pocket-notice" role="status">Payment awaiting your confirmation</p>}
            {pocket.deleting && <p className="pocket-notice" role="status">
              Permanent deletion in progress. This pocket cannot be changed.
            </p>}

            <SharedPocketExpenses
              pocket={pocket}
              rows={sharedData.rows.filter(row => row.pocketId === pocket.id)}
              settlements={sharedData.settlements.filter(row => row.pocketId === pocket.id)}
              uid={user.uid}
              ready={sharedData.ready}
              defaultCurrency={defaultCurrency}
              onSaved={onSaved}
            >
            <details className="pocket-members">

              <summary>Members</summary>

              {pocket.memberIds.map(id => (
                <div key={id} className="pocket-member">
                  {pocket.memberNames[id] || "Member"}
                  {id === user.uid ? " (You)" : ""}
                  {pocket.memberLeftAt?.[id] ? " (Former member)" : ""}
                  {!pocket.archived && pocket.ownerId === user.uid && id !== user.uid && !pocket.memberLeftAt?.[id] && (
                    <button className="delete-button pocket-remove-member" type="button" disabled={busy || !sharedData.ready}
                      onClick={()=>void leaveMember(pocket,id)}>Remove</button>
                  )}
                </div>
              ))}
              {pocket.ownerId === user.uid && !pocket.archived && !pocket.deleting && (
                <div className="pocket-member-invite">
                  {pocket.memberIds.length >= 20 ? <p className="pocket-caption">Member limit reached.</p> :
                    <button className="redesign-button" type="button" disabled={busy}
                      onClick={()=>void inviteMember(pocket)}>
                      {invitation ? "Generate New Invitation" : "+ Add Member"}
                    </button>}
                  {invitation && (
                    <div className="pocket-inline-invitation">
                      <h3>Invite to {pocket.name}</h3>
                      <div className="pocket-qr">
                        <QRCodeCanvas value={invitation.url} size={216} marginSize={4}
                          bgColor="#ffffff" fgColor="#000000" />
                      </div>
                      <p className="pocket-caption">Single-use invitation. Valid for 24 hours. A new invitation replaces the previous code.</p>
                      <input className="pocket-invite-link" value={invitation.url}
                        aria-label="Invitation link" readOnly onFocus={e=>e.target.select()} />
                      <div className="pocket-actions">
                        <button className="redesign-button" type="button"
                          onClick={()=>void copyInvitation(invitation)}>Copy Link</button>
                        <button className="redesign-button" type="button" disabled={busy}
                          onClick={()=>void revokeInvitation(invitation)}>Revoke Invitation</button>
                      </div>
                    </div>
                  )}
                </div>
              )}

            </details>
            </SharedPocketExpenses>

            {!pocket.archived && pocket.ownerId !== user.uid && !pocket.memberLeftAt?.[user.uid] && (
              <button className="redesign-button pocket-archive-button" type="button" disabled={busy || !sharedData.ready}
                onClick={()=>void leaveMember(pocket,user.uid)}>Leave Pocket</button>
            )}
            {pocket.ownerId === user.uid && (
              <div className="pocket-management-actions">
                {!pocket.deleting && <button
                  className="redesign-button pocket-archive-button"
                  type="button"
                  disabled={busy}
                  onClick={() => void archivePocket(pocket)}
                >
                  {pocket.archived ? "Restore Pocket" : "Archive Pocket"}
                </button>}
                <button className="delete-button pocket-delete-button" type="button"
                  disabled={busy} onClick={() => void deletePocket(pocket)}>
                  {busy ? "Please wait..." : pocket.deleting ? "Finish Deletion" : "Delete Pocket"}
                </button>
              </div>
            )}

          </div>

          );
        })}

      </div>
    );
  }

  return (
    <div className="pockets-page">

      {/* CREATE AND INVITE */}

      <details className="pocket-accordion">

        <summary>

          <span>Shared Pockets</span>

        </summary>

        <div className="pocket-accordion-content">

          <h3>Create Pocket</h3>

          <form onSubmit={createPocket}>

            <label htmlFor="pocket-name">Pocket Name</label>

            <input
              id="pocket-name"
              value={name}
              maxLength={80}
              required
              disabled={busy}
              onChange={e => setName(e.target.value)}
            />

            <button
              className="redesign-button"
              type="submit"
              disabled={busy}
            >
              + Create Pocket
            </button>

          </form>


        </div>

      </details>

      {/* JOIN POCKET */}

      <details
        className="pocket-accordion"
        open={Boolean(readPocketInvite())}
      >

        <summary>

          <span>Join a Pocket</span>

        </summary>

        <div className="pocket-accordion-content">

          <form onSubmit={joinPocket}>

            <label htmlFor="pocket-code">
              Invitation Code or Link
            </label>

            <input
              id="pocket-code"
              value={joinCode}
              autoComplete="off"
              disabled={busy}
              onChange={e => setJoinCode(e.target.value)}
              required
            />

            <button
              type="submit"
              className="redesign-button"
              disabled={busy}
            >
              Join Pocket
            </button>

          </form>

          <p className="pocket-caption">
            You can also scan an invitation QR code
            with your phone camera.
          </p>

        </div>

      </details>

      {/* ACTIVE POCKETS */}

      <details className="pocket-accordion">

        <summary>

          <span>My Pockets ({activePockets.length})
            {sharedData.settlements.some(item=>item.toId===user.uid && item.status==="pending" && activePockets.some(p=>p.id===item.pocketId)) &&
              <small className="pocket-confirmation-label">Payment to confirm</small>}
          </span>

        </summary>

        <div className="pocket-accordion-content">
          {renderPocketList(activePockets)}
        </div>

      </details>

      {/* ARCHIVED POCKETS */}

      <details className="pocket-accordion">

        <summary>

          <span>Archived Pockets ({archivedPockets.length})</span>

        </summary>

        <div className="pocket-accordion-content">
          {renderPocketList(archivedPockets)}
        </div>

      </details>

      {message && (
        <p className="pocket-notice" role="status">{message}</p>
      )}

      {error && (
        <p className="pocket-notice" role="alert">{error}</p>
      )}

    </div>
  );
}