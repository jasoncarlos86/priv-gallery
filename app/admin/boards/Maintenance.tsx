'use client';
import IndexPanel from './IndexPanel';
import {useEffect,useState} from 'react';
import {request,fmtBytes} from '../../gallery/boards/client';
type Session={id:string;owner_key:string;name:string;path:string;bytes:number;expires_at:string};
type Inventory={count:number;collisions:number;folders:{path:string;count:number}[];note:string};
type Quota={owner_key:string;owner_name:string;reserved_bytes:string;minimum:string};
export default function Maintenance(){
 const [validation,setValidation]=useState<{fileId:string;status:string;proposedRootPath:string}[]|null>(null);
 const [sessions,setSessions]=useState<Session[]>([]),[inventory,setInventory]=useState<Inventory|null>(null),[skip,setSkip]=useState(0),[more,setMore]=useState(false),[busy,setBusy]=useState(false),[err,setErr]=useState(''),[notice,setNotice]=useState(''),[tick,setTick]=useState(0),[matches,setMatches]=useState<Record<string,string>>({}),[quota,setQuota]=useState<Quota[]|null>(null);
 useEffect(()=>{const c=new AbortController();setErr('');setMatches({});request<{sessions:Session[];more:boolean}>('/api/admin/boards/maintenance?skip='+skip,undefined,c.signal).then(d=>{setSessions(d.sessions);setMore(d.more);}).catch(e=>{if(!c.signal.aborted)setErr(e.message);});return()=>c.abort();},[skip,tick]);
 async function work(fn:()=>Promise<void>){setBusy(true);setErr('');setNotice('');try{await fn();}catch(e){setErr((e as Error).message);}finally{setBusy(false);}}
 const scan=()=>work(async()=>setInventory(await request('/api/admin/boards/maintenance?mode=inventory')));
 const find=()=>work(async()=>{const d=await request<{matches:Record<string,string>;examined:number}>('/api/admin/boards/maintenance?mode=matches&skip='+skip);setMatches(d.matches);setNotice('Examined '+d.examined+' provider entries. '+Object.keys(d.matches).length+' recoverable candidates.');});
 async function recover(s:Session){const fileId=matches[s.id]||window.prompt('ImageKit file ID for '+s.path);if(!fileId?.trim())return;await work(async()=>{await request('/api/admin/boards/maintenance',{op:'recover',id:s.id,fileId:fileId.trim()});setNotice('Upload recovered. No file moved or deleted.');setTick(x=>x+1);});}
 const audit=()=>work(async()=>setQuota((await request<{rows:Quota[]}>('/api/admin/boards/maintenance?mode=quota')).rows));
 const repair=(ownerKey:string)=>work(async()=>{await request('/api/admin/boards/maintenance',{op:'repair_quota',ownerKey});setQuota((await request<{rows:Quota[]}>('/api/admin/boards/maintenance?mode=quota')).rows);setNotice('Quota floor reconciled. No reservations released.');});
 const validate=async(file:File)=>work(async()=>{
   if(file.size>8*1024*1024)throw new Error('Manifest exceeds 8 MB');
   const data=JSON.parse(await file.text());if(!Array.isArray(data.pages))throw new Error('Use an exported folder manifest');
   const items=data.pages.flatMap((page:{items?:unknown[]})=>Array.isArray(page.items)?page.items:[]).slice(0,10);
   const d=await request<{results:{fileId:string;status:string;proposedRootPath:string}[]}>('/api/admin/boards/maintenance',{op:'validate_plan',items});
   setValidation(d.results);setNotice('Checked up to 10 source identities. This does not approve any file move.');
 });
 const manifest=(path:string)=>work(async()=>{
   const pages:unknown[]=[];let offset:number|null=0;
   while(offset!==null&&pages.length<20){const d:{nextSkip:number|null}=await request('/api/admin/boards/maintenance?'+new URLSearchParams({mode:'manifest',folder:path,skip:String(offset)}));pages.push(d);offset=d.nextSkip;}
   const payload={folder:path,generatedAt:new Date().toISOString(),complete:offset===null,nextSkip:offset,pages};
   const url=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='legacy-folder-manifest.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
   setNotice(offset===null?'Folder manifest downloaded. No files moved.':'Partial manifest downloaded; provider page limit reached.');
 });
 return <section className="panel board-maintenance"><h2>Storage maintenance</h2>{err&&<p role="alert" className="gm-err">{err}</p>}{notice&&<p role="status">{notice}</p>}
 <IndexPanel/>
 <section className="board-maintenance-section"><div className="tools"><div><h3>Unconfirmed uploads</h3><p className="muted">Locate provider candidates and recover the exact verified file.</p></div><button className="btn" disabled={busy} onClick={()=>void find()}>Find matching files</button></div>
 {sessions.map(s=><div className="board-admin-row" key={s.id}><div><strong>{s.name}</strong><small>{s.owner_key} · {fmtBytes(Number(s.bytes))} · {s.path}</small>{matches[s.id]&&<small>Provider candidate located</small>}</div><button className="btn" disabled={busy} onClick={()=>void recover(s)}>{matches[s.id]?'Recover candidate':'Recover manually'}</button></div>)}{!sessions.length&&<p>No unconfirmed uploads on this page.</p>}<div className="tools"><button className="btn" disabled={!skip||busy} onClick={()=>setSkip(x=>Math.max(0,x-50))}>Previous</button><button className="btn" disabled={!more||busy} onClick={()=>setSkip(x=>x+50)}>Next</button></div></section>
 <section className="board-maintenance-section"><div className="tools"><div><h3>Quota reconciliation</h3><p className="muted">Find ledger discrepancies. Raise undercounted reservations; never release unresolved uploads automatically.</p></div><button className="btn" disabled={busy} onClick={()=>void audit()}>Audit quotas</button></div>
 {quota&&<>{!quota.length&&<p>No discrepancies in existing usage rows.</p>}{quota.map(u=><div className="board-admin-row" key={u.owner_key}><div><strong>{u.owner_name}</strong><small>Reserved {fmtBytes(Number(u.reserved_bytes))} · calculated floor {fmtBytes(Number(u.minimum))}</small></div>{Number(u.reserved_bytes)<Number(u.minimum)?<button className="btn" disabled={busy} onClick={()=>void repair(u.owner_key)}>Repair undercount</button>:<span>Review excess manually</span>}</div>)}</>}</section>
 <section className="board-maintenance-section"><div className="tools"><div><h3>Legacy migration inventory</h3><p className="muted">Export a dry-run plan with current IDs, logical folders, unique proposed root names and rollback paths. No file moves or permission changes.</p></div><button className="btn" disabled={busy} onClick={()=>void scan()}>{busy?'Working…':'Scan library'}</button></div>
 <label>Verify first 10 sources from exported manifest <input type="file" accept="application/json,.json" disabled={busy} onChange={e=>{const f=e.target.files?.[0];if(f)void validate(f);e.target.value='';}}/></label>{validation&&<div>{validation.map(r=><div className="board-admin-row" key={r.fileId}><div><strong>{r.status}</strong><small>{r.fileId} · {r.proposedRootPath}</small></div></div>)}</div>}
 {inventory&&<><p>{inventory.count} files observed · {inventory.folders.length} folders · {inventory.collisions} potential basename collision groups</p><small>{inventory.note}</small>{inventory.folders.map(f=><div className="board-admin-row" key={f.path}><div>{f.path}<small>{f.count} files</small></div><button className="btn" disabled={busy} onClick={()=>void manifest(f.path)}>Export manifest</button></div>)}</>}</section></section>;
}
