'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import {invalidateClientJson} from './client-json-cache';

const STORAGE_KEY='le-mie-spese:selected-month';
const MODE_KEY='le-mie-spese:selected-month-mode';
const EVENT_NAME='le-mie-spese:selected-month-changed';

type SelectionMode='current'|'fixed';

const valid=(value:string|null):value is string=>Boolean(value&&/^\d{4}-(0[1-9]|1[0-2])$/.test(value));
const validMode=(value:string|null):value is SelectionMode=>value==='current'||value==='fixed';

const padMonth=(value:number)=>String(value).padStart(2,'0');

/** Return YYYY-MM in the device's local timezone (never UTC). */
export const currentMonth=(date=new Date())=>`${date.getFullYear()}-${padMonth(date.getMonth()+1)}`;

const shiftMonth=(month:string,offset:number)=>{
  const [year,monthNumber]=month.split('-').map(Number);
  const shifted=new Date(year,monthNumber-1+offset,1);
  return `${shifted.getFullYear()}-${padMonth(shifted.getMonth()+1)}`;
};

const persist=(month:string,mode:SelectionMode)=>{
  window.localStorage.setItem(STORAGE_KEY,month);
  window.localStorage.setItem(MODE_KEY,mode);
};

const announce=(month:string)=>window.dispatchEvent(new CustomEvent(EVENT_NAME,{detail:month}));
const rotateMonthCaches=()=>invalidateClientJson('/api/stats?','/api/budgets?','/api/trends?');

export function useSharedMonth(){
  const initial=currentMonth();
  const [month,setMonthState]=useState(initial);
  const monthRef=useRef(initial);
  const followsCurrentRef=useRef(true);

  const applyCurrentMonth=useCallback(()=>{
    if(!followsCurrentRef.current)return;
    const next=currentMonth();
    if(monthRef.current===next)return;
    rotateMonthCaches();
    monthRef.current=next;
    persist(next,'current');
    setMonthState(next);
    announce(next);
  },[]);

  useEffect(()=>{
    const now=currentMonth();
    const stored=window.localStorage.getItem(STORAGE_KEY);
    const storedMode=window.localStorage.getItem(MODE_KEY);

    // V4.3.3 stored only YYYY-MM. On the first run after this hotfix, a value
    // equal to the month that has just ended is treated as the old automatic
    // selection. Older historical selections remain fixed.
    const legacyFollowsCurrent=!validMode(storedMode)&&valid(stored)&&(
      stored===now||stored===shiftMonth(now,-1)
    );
    const mode:SelectionMode=validMode(storedMode)
      ?storedMode
      :legacyFollowsCurrent||!valid(stored)?'current':'fixed';
    const next=mode==='current'||!valid(stored)?now:stored;

    if(mode==='current'&&valid(stored)&&stored!==now)rotateMonthCaches();
    followsCurrentRef.current=mode==='current';
    monthRef.current=next;
    persist(next,mode);
    setMonthState(next);

    const sync=(event:Event)=>{
      const detail=(event as CustomEvent<string>).detail;
      const value=valid(detail)?detail:window.localStorage.getItem(STORAGE_KEY);
      if(!valid(value))return;
      const savedMode=window.localStorage.getItem(MODE_KEY);
      const followsCurrent=validMode(savedMode)?savedMode==='current':value===currentMonth();
      followsCurrentRef.current=followsCurrent;
      const resolved=followsCurrent?currentMonth():value;
      if(monthRef.current===resolved)return;
      monthRef.current=resolved;
      setMonthState(resolved);
    };

    const onFocus=()=>applyCurrentMonth();
    const onVisible=()=>{if(document.visibilityState==='visible')applyCurrentMonth()};
    const onPageShow=()=>applyCurrentMonth();
    let midnightTimer:ReturnType<typeof setTimeout>|undefined;
    const scheduleMidnight=()=>{
      const date=new Date();
      const nextMidnight=new Date(date.getFullYear(),date.getMonth(),date.getDate()+1,0,0,1);
      midnightTimer=setTimeout(()=>{
        applyCurrentMonth();
        scheduleMidnight();
      },Math.max(1000,nextMidnight.getTime()-date.getTime()));
    };

    window.addEventListener(EVENT_NAME,sync);
    window.addEventListener('storage',sync);
    window.addEventListener('focus',onFocus);
    window.addEventListener('pageshow',onPageShow);
    document.addEventListener('visibilitychange',onVisible);
    scheduleMidnight();

    return()=>{
      window.removeEventListener(EVENT_NAME,sync);
      window.removeEventListener('storage',sync);
      window.removeEventListener('focus',onFocus);
      window.removeEventListener('pageshow',onPageShow);
      document.removeEventListener('visibilitychange',onVisible);
      if(midnightTimer)clearTimeout(midnightTimer);
    };
  },[applyCurrentMonth]);

  const setMonth=useCallback((value:string)=>{
    if(!valid(value))return;
    const mode:SelectionMode=value===currentMonth()?'current':'fixed';
    followsCurrentRef.current=mode==='current';
    monthRef.current=value;
    persist(value,mode);
    setMonthState(value);
    announce(value);
  },[]);

  return {month,setMonth,isCurrent:month===currentMonth()};
}
