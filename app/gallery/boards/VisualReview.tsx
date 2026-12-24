'use client';
import {useState} from 'react';
import {ScanSearch} from 'lucide-react';
import {compareVideoSamples} from '../../../lib/video-sample-client';
import {request,type MediaItem} from './client';
type Scan={processed:number;failed:number;total:number;indexed:number;compared:number;matches:{left:MediaItem;right:MediaItem;distance:number}[]};
export default function VisualReview({video=false}:{video?:boolean}){
 const [sampleProof,setSampleProof]=useState<Record<string,string>>({});
 const [proof,setProof]=useState<Record<string,string>>({});
 const [data,setData]=useState<Scan|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function scan(){setBusy(true);setError('');try{setData(await request<Scan>(video?'/api/boards/video-visual':'/api/boards/visual',{op:'scan'}));}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 return <section className="visual-review"><div className="visual-heading"><div><h2>{video?'Similar video thumbnails':'Similar images'}</h2><p>{video?'Compare provider poster frames, not entire videos.':'Review visual matches in your uploads.'} Nothing is deleted.</p></div><button disabled={busy} onClick={()=>void scan()}><ScanSearch size={16}/>{busy?'Scanning…':data?'Scan next batch':video?'Scan video thumbnails':'Scan images'}</button></div>
 {error&&<p role="alert">{error}</p>}{data&&<><p role="status">{data.indexed} of {data.total} {video?'videos':'images'} indexed · {data.compared} compared · {data.failed} failed this scan</p><progress value={data.indexed} max={Math.max(data.total,1)}/>
 <div className="visual-pairs">{data.matches.map(p=><div className="visual-pair" key={p.left.id+':'+p.right.id}><div className="visual-images">{[p.left,p.right].map(m=><a href={m.view} key={m.id} target="_blank" rel="noreferrer"><img alt={m.name} src={m.thumb}/><span>{m.name}</span></a>)}</div>{video&&<button disabled={busy} onClick={async()=>{setBusy(true);setError('');try{
 const [l,r]=await Promise.all([p.left,p.right].map(m=>request<{items:MediaItem[]}>('/api/boards?mode=media&fileId='+encodeURIComponent(m.id))));
 if(!l.items[0]||!r.items[0])throw new Error('Video unavailable');
 const result=await compareVideoSamples(l.items[0].view,r.items[0].view);
 setSampleProof(x=>({...x,[p.left.id+':'+p.right.id]:result.matching+'/'+result.total+' frames similar · '+(result.durationSimilar?'similar duration':'different duration')+' · '+(result.aspectSimilar?'similar aspect ratio':'different aspect ratio')+(result.advisoryMatch?' · likely visual match':' · inconclusive')}));
 }catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>Compare 3 frames</button>}{video&&<small role="status">{sampleProof[p.left.id+':'+p.right.id]||''}</small>}<button disabled={busy} onClick={async()=>{setBusy(true);try{const d=await request<{result:string}>('/api/boards/video-review',{left:p.left.id,right:p.right.id,kind:video?'video':'image'});setProof(x=>({...x,[p.left.id+':'+p.right.id]:d.result}));}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>Verify original bytes</button><small role="status">{proof[p.left.id+':'+p.right.id]||''}</small><small>{p.distance===0?'Matching visual fingerprint':p.distance+' fingerprint bits differ'} · review manually</small></div>)}</div>{!data.matches.length&&<p>No visual matches in the indexed comparison window.</p>}<small>Scans six assets at a time and compares up to 300 indexed assets. Failed thumbnails can be retried after one hour. Visual similarity is not proof of duplication.</small></>}
 </section>;
}
