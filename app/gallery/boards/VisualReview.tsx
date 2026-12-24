'use client';
import {useState} from 'react';
import {ScanSearch} from 'lucide-react';
import {request,type MediaItem} from './client';
type Scan={processed:number;failed:number;total:number;indexed:number;compared:number;matches:{left:MediaItem;right:MediaItem;distance:number}[]};
export default function VisualReview(){
 const [data,setData]=useState<Scan|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function scan(){setBusy(true);setError('');try{setData(await request<Scan>('/api/boards/visual',{op:'scan'}));}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 return <section className="visual-review"><div className="visual-heading"><div><h2>Similar images</h2><p>Review visual matches in your uploads. Nothing is deleted.</p></div><button disabled={busy} onClick={()=>void scan()}><ScanSearch size={16}/>{busy?'Scanning…':data?'Scan next batch':'Scan images'}</button></div>
 {error&&<p role="alert">{error}</p>}{data&&<><p role="status">{data.indexed} of {data.total} images indexed · {data.compared} compared · {data.failed} failed this scan</p><progress value={data.indexed} max={Math.max(data.total,1)}/>
 <div className="visual-pairs">{data.matches.map(p=><div className="visual-pair" key={p.left.id+':'+p.right.id}><div className="visual-images">{[p.left,p.right].map(m=><a href={m.view} key={m.id} target="_blank" rel="noreferrer"><img alt={m.name} src={m.thumb}/><span>{m.name}</span></a>)}</div><small>{p.distance===0?'Matching visual fingerprint':p.distance+' fingerprint bits differ'} · review manually</small></div>)}</div>{!data.matches.length&&<p>No visual matches in the indexed comparison window.</p>}<small>Scans six images at a time and compares up to 300 indexed images. Failed thumbnails can be retried after one hour. Visual similarity is not proof of duplication.</small></>}
 </section>;
}
