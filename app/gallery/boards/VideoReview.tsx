'use client';
import {useState} from 'react';
import {request,fmtBytes} from './client';
type Pair={left_id:string;right_id:string;left_name:string;right_name:string;size:string};
export default function VideoReview(){
 const [pairs,setPairs]=useState<Pair[]|null>(null),[results,setResults]=useState<Record<string,string>>({}),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function scan(){setBusy(true);setError('');try{const d=await request<{pairs:Pair[]}>('/api/boards/video-review');setPairs(d.pairs);setResults({});}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 async function verify(p:Pair){setBusy(true);setError('');try{const d=await request<{result:string}>('/api/boards/video-review',{left:p.left_id,right:p.right_id});setResults(x=>({...x,[p.left_id+p.right_id]:d.result}));}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 return <section className="visual-review"><div className="visual-heading"><div><h2>Video duplicate review</h2><p>Find same-size candidates and verify original file bytes (up to 32 MiB each).</p></div><button disabled={busy} onClick={()=>void scan()}>{busy?'Working…':'Find candidates'}</button></div>{error&&<p role="alert">{error}</p>}
 {pairs?.map(p=><div className="video-review-row" key={p.left_id+p.right_id}><div><strong>{p.left_name}</strong><strong>{p.right_name}</strong><small>{fmtBytes(Number(p.size))} each · {results[p.left_id+p.right_id]==='identical'?'Byte-identical':results[p.left_id+p.right_id]==='different'?'Different files':results[p.left_id+p.right_id]==='too-large'?'Too large to verify':'Candidate only'}</small></div><button disabled={busy||Number(p.size)>32*1024**2} onClick={()=>void verify(p)}>Verify bytes</button></div>)}{pairs&&!pairs.length&&<p>No equal-size candidates in the latest 500 videos.</p>}<small>Review only. No files are deleted. Re-encoded videos and visual video similarity are not detected here.</small></section>;
}
