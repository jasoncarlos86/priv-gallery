'use client';
import { useEffect, useRef } from 'react';

/** One request at a time, pause when hidden, retry on focus/online, and abort on unmount. */
export function useVisiblePoll(run: (signal:AbortSignal)=>Promise<void>, interval=10_000, enabled=true, refreshEvent?:string) {
  const latest=useRef(run);
  latest.current=run;
  useEffect(()=>{
    if(!enabled)return;
    let stopped=false, timer:ReturnType<typeof setTimeout>|undefined, active:AbortController|null=null, again=false;
    const schedule=()=>{if(!stopped&&!document.hidden){clearTimeout(timer);timer=setTimeout(tick,interval);}};
    const tick=async()=>{
      if(stopped||document.hidden)return;
      clearTimeout(timer);
      if(active){again=true;return;}
      active=new AbortController();
      try{await latest.current(active.signal);}catch{/* preserve last good data */}
      finally{active=null;if(again&&!stopped){again=false;void tick();}else schedule();}
    };
    const visibility=()=>{if(document.hidden){clearTimeout(timer);}else void tick();};
    void tick();
    document.addEventListener('visibilitychange',visibility);
    window.addEventListener('focus',tick);window.addEventListener('online',tick);
    if(refreshEvent)window.addEventListener(refreshEvent,tick);
    return()=>{stopped=true;clearTimeout(timer);active?.abort();document.removeEventListener('visibilitychange',visibility);
      window.removeEventListener('focus',tick);window.removeEventListener('online',tick);if(refreshEvent)window.removeEventListener(refreshEvent,tick);};
  },[interval,enabled,refreshEvent]);
}
