'use client';
import {useCallback,useEffect,useState} from 'react';
import {Heart,MessageCircle,Trash2,Flag} from 'lucide-react';
import {request} from './client';
type Comment={id:string;author:string;body:string;created:string;canRemove:boolean};
type Data={likes:number;liked:boolean;comments:Comment[];nextSkip:number|null};
export default function Discussion({id}:{id:string}){
 const [data,setData]=useState<Data|null>(null),[body,setBody]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const load=useCallback(async(skip=0,signal?:AbortSignal)=>{try{const d=await request<Data>('/api/boards/discussion?'+new URLSearchParams({id,skip:String(skip)}),undefined,signal);if(!signal?.aborted)setData(old=>skip&&old?{...d,comments:[...old.comments,...d.comments]}:d);}catch(e){if(!signal?.aborted)setError((e as Error).message);}},[id]);
 useEffect(()=>{const c=new AbortController();setData(null);setError('');void load(0,c.signal);return()=>c.abort();},[load]);
 async function act(op:Record<string,unknown>){setBusy(true);setError('');try{await request('/api/boards/discussion',{id,...op});if(op.op==='comment')setBody('');if(op.op==='report_comment')setNotice('Comment reported for moderation.');await load();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 return <details className="board-discussion"><summary><MessageCircle size={20}/> Discussion <span>{data?data.likes+' likes':''}</span></summary>
 {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}{!data&&!error&&<p role="status">Loading…</p>}
 {data&&<><button className={data.liked?'is-liked':''} aria-pressed={data.liked} disabled={busy} onClick={()=>void act({op:'like',liked:!data.liked})}><Heart size={18} fill={data.liked?'currentColor':'none'}/> {data.liked?'Liked':'Like board'} · {data.likes}</button>
 <form onSubmit={e=>{e.preventDefault();void act({op:'comment',body});}}><label>Comment<textarea value={body} onChange={e=>setBody(e.target.value)} maxLength={1000} placeholder="Share a thoughtful comment…"/></label><button className="board-primary" disabled={busy||!body.trim()}>Post comment</button></form>
 <div className="discussion-comments">{data.comments.map(c=><article key={c.id}><div><strong>{c.author}</strong><time dateTime={c.created}>{new Date(c.created).toLocaleDateString()}</time><button disabled={busy} aria-label={'Report comment by '+c.author} onClick={()=>{const reason=window.prompt('Reason for reporting this comment');if(reason?.trim())void act({op:'report_comment',commentId:c.id,reason});}}><Flag size={15}/></button>{c.canRemove&&<button title="Remove comment" aria-label={'Remove comment by '+c.author} disabled={busy} onClick={()=>void act({op:'remove_comment',commentId:c.id})}><Trash2 size={15}/></button>}</div><p>{c.body}</p></article>)}</div>
 {!data.comments.length&&<p>No comments yet.</p>}{data.nextSkip!==null&&<button disabled={busy} onClick={()=>void load(data.nextSkip!)}>Older comments</button>}</>}
 </details>;
}
