'use client';
import {useEffect,useState} from 'react';
import {Bookmark,Trash2} from 'lucide-react';
import {request} from './client';
type Saved={id:string;name:string;mode:string;kind:string;query:string;tag:string};
export default function SavedSearches({mode,kind,query,tag}:{mode:string;kind:string;query:string;tag:string}){
 const [saved,setSaved]=useState<Saved[]>([]),[name,setName]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function load(signal?:AbortSignal){try{const d=await request<{searches:Saved[]}>('/api/boards/searches',undefined,signal);if(!signal?.aborted)setSaved(d.searches);}catch(e){if(!signal?.aborted)setError((e as Error).message);}}
 useEffect(()=>{const c=new AbortController();void load(c.signal);return()=>c.abort();},[]);
 async function act(data:Record<string,unknown>){setBusy(true);setError('');try{await request('/api/boards/searches',data);setName('');await load();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 return <details className="saved-searches"><summary><Bookmark size={18}/> Saved searches <span>{saved.length}</span></summary>
 <p>Keep this search and come back to it later. New matches show up by themselves.</p><form onSubmit={e=>{e.preventDefault();void act({op:'create',name,mode,kind,query,tag});}}><input aria-label="Name for this search" placeholder="Name this search" maxLength={60} value={name} onChange={e=>setName(e.target.value)}/><button disabled={busy||!name.trim()}>Save search</button></form>
 {error&&<p role="alert">{error}</p>}{saved.map(s=><div className="saved-search-row" key={s.id}><a href={'/gallery/boards?'+new URLSearchParams({mode:s.mode,kind:s.kind,q:s.query,tag:s.tag})}>{s.name}<small>{s.mode} · {s.kind}{s.tag?' · '+s.tag:''}</small></a><button aria-label={'Remove '+s.name} disabled={busy} onClick={()=>void act({op:'remove',id:s.id})}><Trash2 size={16}/></button></div>)}</details>
}
