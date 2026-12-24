'use client';
import {useEffect,useState} from 'react';
import {Bell,Heart,MessageCircle,Users,RefreshCw} from 'lucide-react';
import {request} from './client';
type Event={id:string;boardId:string;name:string;who:string;event:'comment'|'like'|'invite';at:string;unread:boolean};
type Data={events:Event[];unread:number};
export default function ActivityFeed(){
 const [data,setData]=useState<Data|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 async function load(signal?:AbortSignal){setBusy(true);setError('');try{const d=await request<Data>('/api/boards/activity',undefined,signal);if(!signal?.aborted)setData(d);}catch(e){if(!signal?.aborted)setError((e as Error).message);}finally{if(!signal?.aborted)setBusy(false);}}
 useEffect(()=>{const c=new AbortController();void load(c.signal);return()=>c.abort();},[]);
 return <section className="activity-feed"><header><h2><Bell size={20}/> Recent activity {data?.unread? '· '+data.unread+' unread':''}</h2><div className="board-actions"><button disabled={busy} onClick={()=>void load()}><RefreshCw size={16}/> Refresh</button><button disabled={busy||!data?.unread} onClick={async()=>{setBusy(true);try{await request('/api/boards/activity',{op:'seen'});window.dispatchEvent(new Event('board:activity'));await load();}catch(e){setError((e as Error).message);setBusy(false);}}}>Mark all read</button></div></header>
 {error&&<p role="alert">{error}</p>}{busy&&!data&&<p role="status">Loading activity…</p>}{data?.events.map(e=><a className={'activity-event'+(e.unread?' unread':'')} key={e.id} href={'/gallery/boards?id='+e.boardId}>{e.event==='like'?<Heart/>:e.event==='comment'?<MessageCircle/>:<Users/>}<span><strong>{e.who}</strong> {e.event==='like'?'liked':e.event==='comment'?'commented on':'invited you to'} <strong>{e.name}</strong><small>{new Date(e.at).toLocaleString()}</small></span>{e.unread&&<span aria-label="Unread" className="unread-dot"/>}</a>)}{data&&!data.events.length&&<p>No recent activity.</p>}<small>Latest 60 current likes, comments and invitations within 90 days. Withdrawn content is not shown.</small></section>
}
