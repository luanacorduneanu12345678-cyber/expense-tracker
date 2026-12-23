import { useEffect, useState } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { db } from "./firebase";
import { readSharedRow, readSettlement, type Pocket, type SharedExpense, type Settlement } from "./sharedExpenses";

type SharedData = {
  account: string;
  pockets: Pocket[];
  rows: SharedExpense[];
  settlements: Settlement[];
  pocketsReady: boolean;
  ready: boolean;
  error: string;
};

function empty(account = ""): SharedData {
  return { account, pockets: [], rows: [], settlements: [], pocketsReady: false, ready: false, error: "" };
}

export function useSharedPockets(uid: string | undefined): SharedData {
  const [data, setData] = useState<SharedData>(() => empty());

  useEffect(() => {
    if (!uid) { setData(empty()); return; }
    let live = true;
    let pockets: Pocket[] = [];
    let pocketsReady = false;
    let pocketError = "";
    const listeners = new Map<string,{key:string,stop:()=>void}>();
    const rows = new Map<string,SharedExpense[]>();
    const settlements = new Map<string,Settlement[]>();
    const pending = new Set<string>();
    const failures = new Set<string>();

    function publish() {
      if (!live) return;
      setData({ account:uid!, pockets:[...pockets],
        rows:pockets.flatMap(p=>rows.get(p.id)||[]),
        settlements:pockets.flatMap(p=>settlements.get(p.id)||[]),
        pocketsReady, ready:pocketsReady && pending.size===0 && failures.size===0,
        error:pocketError || (failures.size ? "Some shared records could not be loaded. Totals may be incomplete." : "") });
    }

    function removeListener(id:string) {
      listeners.get(id)?.stop();
      listeners.delete(id); rows.delete(id); settlements.delete(id);
      for(const suffix of [":expenses",":settlements"]) { pending.delete(id+suffix); failures.delete(id+suffix); }
    }

    setData(empty(uid));
    const stop = onSnapshot(query(collection(db,"pockets"),where("memberIds","array-contains",uid)),snapshot=>{
      pockets=snapshot.docs.map(entry=>({...entry.data(),id:entry.id} as Pocket));
      pocketsReady=true; pocketError="";
      const allowed=new Set(pockets.map(p=>p.id));
      for(const id of listeners.keys()) if(!allowed.has(id)) removeListener(id);
      for(const pocket of pockets) {
        const id=pocket.id;
        const cutoff=pocket.memberLeftAt?.[uid];
        const key=cutoff ? cutoff.seconds+":"+cutoff.nanoseconds : "active";
        if(listeners.get(id)?.key===key) continue;
        removeListener(id);
        const expenseKey=id+":expenses", settlementKey=id+":settlements";
        pending.add(expenseKey); pending.add(settlementKey);
        const expenseRef=collection(db,"pockets",id,"expenses");
        const settlementRef=collection(db,"pockets",id,"settlements");
        const expenseQuery=cutoff ? query(expenseRef,where("createdAt","<=",cutoff)) : expenseRef;
        const settlementQuery=cutoff ? query(settlementRef,where("createdAt","<=",cutoff)) : settlementRef;
        const isCurrent=()=>live && listeners.get(id)?.key===key;
        const fail=(part:string,error:unknown)=>{
          console.error("Shared records:",error);
          if(!isCurrent()) return;
          if(part===expenseKey) rows.delete(id); else settlements.delete(id);
          pending.delete(part); failures.add(part); publish();
        };
        const expStop=onSnapshot(expenseQuery,result=>{
          if(!isCurrent()) return;
          rows.set(id,result.docs.flatMap(entry=>{const row=readSharedRow(entry.id,id,entry.data());return row?[row]:[];}));
          pending.delete(expenseKey);failures.delete(expenseKey);publish();
        },error=>fail(expenseKey,error));
        const setStop=onSnapshot(settlementQuery,result=>{
          if(!isCurrent()) return;
          settlements.set(id,result.docs.flatMap(entry=>{const row=readSettlement(entry.id,id,entry.data());return row?[row]:[];}));
          pending.delete(settlementKey);failures.delete(settlementKey);publish();
        },error=>fail(settlementKey,error));
        listeners.set(id,{key,stop:()=>{expStop();setStop();}});
      }
      publish();
    },error=>{
      console.error("Pockets:",error);
      pockets=[];pocketsReady=false;pocketError="Unable to load shared pockets.";
      for(const id of listeners.keys())removeListener(id);
      publish();
    });
    return ()=>{live=false;stop();listeners.forEach(item=>item.stop());};
  },[uid]);

  return data.account === (uid || "") ? data : empty(uid);
}