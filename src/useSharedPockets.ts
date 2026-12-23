import { useEffect, useState } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { db } from "./firebase";
import { readSharedRow, type Pocket, type SharedExpense } from "./sharedExpenses";

type SharedData = {
  account: string;
  pockets: Pocket[];
  rows: SharedExpense[];
  pocketsReady: boolean;
  ready: boolean;
  error: string;
};

function empty(account = ""): SharedData {
  return { account, pockets: [], rows: [], pocketsReady: false, ready: false, error: "" };
}

export function useSharedPockets(uid: string | undefined): SharedData {
  const [data, setData] = useState<SharedData>(() => empty());

  useEffect(() => {
    if (!uid) { setData(empty()); return; }
    let live = true;
    let pockets: Pocket[] = [];
    let pocketsReady = false;
    let pocketError = "";
    const listeners = new Map<string, () => void>();
    const rows = new Map<string, SharedExpense[]>();
    const pending = new Set<string>();
    const failures = new Set<string>();

    function publish() {
      if (!live) return;
      setData({
        account: uid!,
        pockets: [...pockets],
        rows: pockets.flatMap(p => rows.get(p.id) || []),
        pocketsReady,
        ready: pocketsReady && pending.size === 0 && failures.size === 0,
        error: pocketError || (failures.size
          ? "Some shared expenses could not be loaded. Totals may be incomplete."
          : ""),
      });
    }

    setData(empty(uid));
    const stop = onSnapshot(
      query(collection(db, "pockets"), where("memberIds", "array-contains", uid)),
      snapshot => {
        pockets = snapshot.docs.map(entry => ({ ...entry.data(), id: entry.id } as Pocket));
        pocketsReady = true;
        pocketError = "";
        const allowed = new Set(pockets.map(p => p.id));
        for (const [id, unsubscribe] of listeners) {
          if (!allowed.has(id)) {
            unsubscribe();
            listeners.delete(id);
            rows.delete(id);
            pending.delete(id);
            failures.delete(id);
          }
        }
        for (const pocket of pockets) {
          if (listeners.has(pocket.id)) continue;
          const id = pocket.id;
          pending.add(id);
          const unsubscribe = onSnapshot(
            collection(db, "pockets", id, "expenses"),
            result => {
              if (!live || !listeners.has(id)) return;
              rows.set(id, result.docs.flatMap(entry => {
                const row = readSharedRow(entry.id, id, entry.data());
                return row ? [row] : [];
              }));
              pending.delete(id);
              failures.delete(id);
              publish();
            },
            error => {
              console.error("Shared expenses:", error);
              if (!live || !listeners.has(id)) return;
              rows.delete(id);
              pending.delete(id);
              failures.add(id);
              publish();
            }
          );
          listeners.set(id, unsubscribe);
        }
        publish();
      },
      error => {
        console.error("Pockets:", error);
        pockets = [];
        pocketsReady = false;
        pocketError = "Unable to load shared pockets. Personal expenses are still available.";
        listeners.forEach(unsubscribe => unsubscribe());
        listeners.clear(); rows.clear(); pending.clear(); failures.clear();
        publish();
      }
    );

    return () => {
      live = false;
      stop();
      listeners.forEach(unsubscribe => unsubscribe());
    };
  }, [uid]);

  return data.account === (uid || "") ? data : empty(uid);
}
