'use client';
import {useEffect,useState} from 'react';
import {ScanSearch,RefreshCw} from 'lucide-react';
import {request} from '../../gallery/boards/client';
type Row={media:'image'|'video';total:number;indexed:number;retrying:number};
export default function IndexPanel(){
 const [rows,setRows]=useState<Row[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 async function load(signal?:AbortSignal){try{const d=await request<{rows:Row[]}>('/api/admin/boards/index',undefined,signal);if(!signal?.aborted)setRows(d.rows);}catch(e){if(!signal?.aborted)setError((e as Error).message);}}
 useEffect(()=>{const c=new AbortController();void load(c.signal);return()=>c.abort();},[]);
 async function run(kind:'image'|'video'){setBusy(true);setError('');setNotice('');try{const d=await request<{claimed:number;processed:number;failed:number}>('/api/admin/boards/index',{kind});setNotice(d.processed+' indexed, '+d.failed+' failed, '+d.claimed+' claimed.');await load();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 return <section className="board-maintenance-section index-panel"><div className="tools"><div><h3><ScanSearch size={18}/> Media indexing</h3><p className="muted">Bounded thumbnail jobs. No file moves or deletes.</p></div><button className="btn" disabled={busy} onClick={()=>void load()}><RefreshCw size={15}/> Refresh</button></div>
 {(['image','video'] as const).map(k=>{const r=rows.find(x=>x.media===k);return <div className="board-admin-row" key={k}><div><strong>{k==='image'?'Image fingerprints':'Video thumbnail fingerprints'}</strong><small>{r?r.indexed+' / '+r.total+' indexed · '+r.retrying+' claimed or waiting to retry':'No indexed assets or status unavailable'}</small><progress value={r?.indexed||0} max={Math.max(r?.total||0,1)}/></div><button className="btn" disabled={busy} onClick={()=>void run(k)}>Index next batch</button></div>})}
 {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}</section>
}
