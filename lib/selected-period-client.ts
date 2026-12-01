'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import {invalidateClientJson} from './client-json-cache';

const LEGACY_MONTH_KEY='le-mie-spese:selected-month';
const LEGACY_MODE_KEY='le-mie-spese:selected-month-mode';
const PERIOD_STATE_KEY='le-mie-spese:selected-period:v3';
const EVENT_NAME='le-mie-spese:selected-month-changed';
const PERIOD_STATE_VERSION=3;
const APP_TIME_ZONE='Europe/Rome';
const ROLLOVER_CHECK_MS=30_000;

type AutomaticPeriodState={version:3;mode:'automatic';month:string};
type HistoricalPeriodState={version:3;mode:'historical';month:string;intent:'user';selectedAt:number};
type PeriodState=AutomaticPeriodState|HistoricalPeriodState;

const validMonth=(value:unknown):value is string=>typeof value==='string'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(value);

/** Return YYYY-MM in Qoomia's server timezone so client and API agree at rollover. */
export function currentMonth(date=new Date()){
  const parts=new Intl.DateTimeFormat('en-CA',{
    timeZone:APP_TIME_ZONE,
    year:'numeric',
    month:'2-digit',
  }).formatToParts(date);
  const year=parts.find(part=>part.type==='year')?.value;
  const month=parts.find(part=>part.type==='month')?.value;
  return year&&month?`${year}-${month}`:`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}`;
}

const automaticState=(date=new Date()):AutomaticPeriodState=>({
  version:PERIOD_STATE_VERSION,
  mode:'automatic',
  month:currentMonth(date),
});

function parseTrustedPeriodState(raw:string|null,now=new Date()):PeriodState|null{
  if(!raw)return null;
  try{
    const value=JSON.parse(raw) as Partial<PeriodState>;
    if(value.version!==PERIOD_STATE_VERSION||!validMonth(value.month))return null;
    if(value.mode==='historical'&&value.intent==='user'&&typeof value.selectedAt==='number'&&Number.isFinite(value.selectedAt)){
      return {version:PERIOD_STATE_VERSION,mode:'historical',month:value.month,intent:'user',selectedAt:value.selectedAt};
    }
    if(value.mode==='automatic')return automaticState(now);
  }catch{}
  return null;
}

export function resolvePeriodState(raw:string|null,now=new Date()):PeriodState{
  return parseTrustedPeriodState(raw,now)||automaticState(now);
}

function readPeriodState(now=new Date()):PeriodState{
  if(typeof window==='undefined')return automaticState(now);
  return resolvePeriodState(window.localStorage.getItem(PERIOD_STATE_KEY),now);
}

function persistPeriodState(state:PeriodState){
  window.localStorage.setItem(PERIOD_STATE_KEY,JSON.stringify(state));
  // Keep the legacy key synchronized for older consumers, but never use it to
  // infer historical intent: only a V3 state carrying intent:'user' can do so.
  window.localStorage.setItem(LEGACY_MONTH_KEY,state.month);
  window.localStorage.removeItem(LEGACY_MODE_KEY);
}

const rotatePeriodCaches=()=>invalidateClientJson(
  '/api/stats?',
  '/api/budgets?',
  '/api/trends?',
  '/api/transactions?',
);

const announce=(month:string)=>window.dispatchEvent(new CustomEvent(EVENT_NAME,{detail:month}));

export function useSharedMonth(){
  const initial=currentMonth();
  const [month,setMonthState]=useState(initial);
  const monthRef=useRef(initial);
  const modeRef=useRef<PeriodState['mode']>('automatic');

  const applyState=useCallback((state:PeriodState,{broadcast=false,invalidate=false}={})=>{
    const changed=monthRef.current!==state.month||modeRef.current!==state.mode;
    modeRef.current=state.mode;
    monthRef.current=state.month;
    persistPeriodState(state);
    if(invalidate&&changed)rotatePeriodCaches();
    setMonthState(current=>current===state.month?current:state.month);
    if(broadcast&&changed)announce(state.month);
  },[]);

  const reconcileAutomaticPeriod=useCallback(()=>{
    if(modeRef.current!=='automatic')return;
    const next=automaticState();
    if(monthRef.current===next.month)return;
    applyState(next,{broadcast:true,invalidate:true});
  },[applyState]);

  useEffect(()=>{
    // Legacy month/mode keys are intentionally not trusted. Before V3 they did
    // not prove a deliberate user action and could pin every screen to the
    // month that had just ended. Only V3 + intent:'user' preserves history.
    const raw=window.localStorage.getItem(PERIOD_STATE_KEY);
    const stored=resolvePeriodState(raw);
    const migratingLegacyState=parseTrustedPeriodState(raw)===null;
    applyState(stored,{invalidate:migratingLegacyState||stored.month!==monthRef.current});

    const sync=()=>{
      const next=readPeriodState();
      const changed=next.month!==monthRef.current||next.mode!==modeRef.current;
      modeRef.current=next.mode;
      monthRef.current=next.month;
      if(changed)setMonthState(next.month);
    };
    const onStorage=(event:StorageEvent)=>{
      if(event.key===PERIOD_STATE_KEY)sync();
    };
    const onFocus=()=>reconcileAutomaticPeriod();
    const onVisible=()=>{if(document.visibilityState==='visible')reconcileAutomaticPeriod()};
    const onPageShow=()=>reconcileAutomaticPeriod();
    const rolloverTimer=window.setInterval(reconcileAutomaticPeriod,ROLLOVER_CHECK_MS);

    window.addEventListener(EVENT_NAME,sync);
    window.addEventListener('storage',onStorage);
    window.addEventListener('focus',onFocus);
    window.addEventListener('pageshow',onPageShow);
    document.addEventListener('visibilitychange',onVisible);

    return()=>{
      window.removeEventListener(EVENT_NAME,sync);
      window.removeEventListener('storage',onStorage);
      window.removeEventListener('focus',onFocus);
      window.removeEventListener('pageshow',onPageShow);
      document.removeEventListener('visibilitychange',onVisible);
      window.clearInterval(rolloverTimer);
    };
  },[applyState,reconcileAutomaticPeriod]);

  const setMonth=useCallback((value:string)=>{
    if(!validMonth(value))return;
    const now=currentMonth();
    const next:PeriodState=value===now
      ?automaticState()
      :{version:PERIOD_STATE_VERSION,mode:'historical',month:value,intent:'user',selectedAt:Date.now()};
    applyState(next,{broadcast:true,invalidate:true});
  },[applyState]);

  return {month,setMonth,isCurrent:month===currentMonth()};
}
