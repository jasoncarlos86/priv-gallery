'use client';
import { Suspense,useCallback,useEffect,useRef,useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft,Compass,Folder,Globe,Lock,Users,Upload,Plus,Image,Play,Search,MoreHorizontal,Share2,ChevronLeft,ChevronRight,X,Flag } from 'lucide-react';
import { boardPost,request,visibilityLabels,fmtBytes,type BoardInfo,type MediaItem,type Usage,type Visibility } from './client';
import BoardUpload from './BoardUpload';
import './boards.css';

type ResponseData={boards?:BoardInfo[];board?:BoardInfo;items?:MediaItem[];members?:{key:string;name:string}[];nextSkip:number|null;usage?:Usage};
function VisibilityIcon({value}:{value:Visibility}){return value==='private'?<Lock size={14}/>:value==='shared'?<Users size={14}/>:<Globe size={14}/>;}
function BoardForm({board,onDone,onCancel}:{board?:BoardInfo;onDone:(b?:BoardInfo)=>void;onCancel:()=>void}){
  const [name,setName]=useState(board?.name||''),[description,setDescription]=useState(board?.description||''),[visibility,setVisibility]=useState<Visibility>(board?.visibility||'private'),[err,setErr]=useState(''),[busy,setBusy]=useState(false);
  async function save(e:React.FormEvent){e.preventDefault();setBusy(true);setErr('');try{const d=await boardPost<{board?:BoardInfo}>({op:board?'update':'create',id:board?.id,name,description,visibility});onDone(d.board);}catch(e){setErr((e as Error).message);}finally{setBusy(false);}}
  return <form className="board-form" onSubmit={save}><h2>{board?'Edit board':'Create board'}</h2><label>Name<input required maxLength={100} value={name} onChange={e=>setName(e.target.value)}/></label><label>Description<textarea maxLength={1000} value={description} onChange={e=>setDescription(e.target.value)}/></label><label>Visibility<select value={visibility} onChange={e=>setVisibility(e.target.value as Visibility)}>{Object.entries(visibilityLabels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label><p>Community boards are available only to active registered members. Legacy gallery items remain visible only to you and only while you have access.</p>{err&&<p role="alert">{err}</p>}<div className="board-actions"><button type="button" onClick={onCancel}>Cancel</button><button className="board-primary" disabled={busy||!name.trim()}>Save board</button></div></form>;
}
function Viewer({items,index,onChange,onClose}:{items:MediaItem[];index:number;onChange:(n:number)=>void;onClose:()=>void}){
  const ref=useRef<HTMLDialogElement>(null),it=items[index];useEffect(()=>{const d=ref.current;if(!d)return;d.showModal();return()=>d.close();},[]);
  return <dialog className="board-viewer" ref={ref} onCancel={e=>{e.preventDefault();onClose();}} onKeyDown={e=>{if(e.target instanceof HTMLVideoElement)return;if(e.key==='ArrowLeft'&&index>0)onChange(index-1);if(e.key==='ArrowRight'&&index<items.length-1)onChange(index+1);}}>
    <header><strong>{it.name}</strong><span>{index+1} / {items.length}</span><button aria-label="Close viewer" onClick={onClose}><X/></button></header>
    <div className="board-viewer-content"><button aria-label="Previous" disabled={!index} onClick={()=>onChange(index-1)}><ChevronLeft/></button>
    {it.media==='video'?<video key={it.id} controls playsInline preload="metadata" src={it.view}/>:it.media==='audio'?<audio controls src={it.view}/>:<img key={it.id} src={it.view} alt={it.name}/>}
    <button aria-label="Next" disabled={index===items.length-1} onClick={()=>onChange(index+1)}><ChevronRight/></button></div>
  </dialog>;
}
function Workspace(){
  const p=useSearchParams(),id=p.get('id')||'',mode=p.get('mode')||'mine';
  const [data,setData]=useState<ResponseData|null>(null),[mine,setMine]=useState<BoardInfo[]>([]),[query,setQuery]=useState(''),[search,setSearch]=useState(''),[busy,setBusy]=useState(false),[err,setErr]=useState(''),[notice,setNotice]=useState(''),[form,setForm]=useState<'new'|'edit'|null>(null),[viewer,setViewer]=useState<number|null>(null),[invite,setInvite]=useState(''),[upload,setUpload]=useState(false),[saving,setSaving]=useState(false);
  const version=useRef(0);
  const reload=useCallback(async(append=false,skip=0,keep=false)=>{
    const seq=++version.current;setBusy(true);setErr('');
    if(!append&&!keep)setData(null);
    try{const params=new URLSearchParams({mode,skip:String(skip),q:search});if(id)params.set('id',id);
      const d=await request<ResponseData>('/api/boards?'+params);
      if(seq!==version.current)return;
      setData(prev=>append&&prev?{...d,boards:[...(prev.boards||[]),...(d.boards||[])],items:[...(prev.items||[]),...(d.items||[])]}:d);
    }catch(e){if(seq===version.current)setErr((e as Error).message);}finally{if(seq===version.current)setBusy(false);}
  },[mode,id,search]);
  const loadMine=useCallback(()=>request<{boards:BoardInfo[]}>('/api/boards?mode=mine&compact=1').then(d=>setMine(d.boards)).catch(()=>{}),[]);
  useEffect(()=>{void reload();void loadMine();setViewer(null);setForm(null);setUpload(false);return()=>{version.current++;};},[reload,loadMine]);
  async function action(b:Record<string,unknown>,success='Updated'){
    setSaving(true);setErr('');setNotice('');
    try{await boardPost(b);setNotice(success);void reload();void loadMine();}catch(e){setErr((e as Error).message);}finally{setSaving(false);}
  }
  const board=data?.board,items=data?.items||[],boards=data?.boards||[],usage=data?.usage;
  const title=board?.name||(mode==='community'?'Explore community':mode==='shared'?'Shared with me':mode==='uploads'?'My uploads':'My boards');
  return <main className="boards-shell">
    <aside className="boards-nav"><a href="/gallery" className="boards-brand"><Image size={23}/> Priv Gallery</a><a className="boards-back" href="/gallery"><ArrowLeft size={16}/> Back to gallery</a><button className="board-primary" onClick={()=>setForm('new')}><Plus size={18}/> Create board</button>
      <span className="boards-label">Discover</span><a href="/gallery"><Compass size={17}/> For you</a><a href="/gallery/boards?mode=community" aria-current={!id&&mode==='community'?'page':undefined}><Globe size={17}/> Community</a>
      <span className="boards-label">My library</span><a href="/gallery/boards?mode=uploads" aria-current={!id&&mode==='uploads'?'page':undefined}><Upload size={17}/> My uploads</a><a href="/gallery/boards" aria-current={!id&&mode==='mine'?'page':undefined}><Folder size={17}/> My boards</a><a href="/gallery/boards?mode=shared" aria-current={!id&&mode==='shared'?'page':undefined}><Users size={17}/> Shared with me</a>
      {mine.length>0&&<><span className="boards-label">Your boards</span>{mine.map(b=><a key={b.id} href={'/gallery/boards?id='+b.id} aria-current={b.id===id?'page':undefined}><VisibilityIcon value={b.visibility}/><span>{b.name}</span></a>)}</>}
    </aside>
    <section className="boards-content">
      <header className="boards-header"><div><h1>{title}</h1>{board?<p>{board.description||visibilityLabels[board.visibility]+' · '+board.owner}</p>:<p>{mode==='community'?'Discover boards published by registered members.':mode==='uploads'?'Your personal media library. Uploads are private by default.':mode==='shared'?'Boards you have been invited to view.':'Organise images and videos without duplicating files.'}</p>}</div><div className="board-actions">
        {board?.owned&&<><button onClick={()=>setForm('edit')}><MoreHorizontal size={16}/> Edit board</button><a className="board-button" href={'/gallery/boards?mode=uploads&target='+board.id}><Upload size={16}/> Upload</a></>}
        {!id&&mode==='uploads'&&<button className="board-primary" onClick={()=>setUpload(x=>!x)}><Upload size={16}/> Upload media</button>}
        {!id&&mode==='mine'&&<button onClick={()=>void action({op:'import_collections'},'Existing collections imported as private boards.')} disabled={saving}>Import collections</button>}
        {board&&!board.owned&&<button onClick={()=>{const reason=window.prompt('Why are you reporting this board?');if(reason?.trim())void action({op:'report',id:board.id,reason},'Report sent.');}}><Flag size={16}/> Report</button>}
      </div></header>
      {mode==='community'&&!id&&<form className="boards-search" onSubmit={e=>{e.preventDefault();setSearch(query);}}><Search size={18}/><input aria-label="Search community boards" placeholder="Search boards" value={query} onChange={e=>setQuery(e.target.value)}/><button>Search</button></form>}
      {mode==='uploads'&&!id&&usage&&(upload||p.has('target')||items.length===0)&&<BoardUpload boards={mine} usage={usage} initial={p.get('target')||undefined} onDone={()=>void reload(false,0,true)}/>}
      {err&&<div className="board-message" role="alert">{err} <button onClick={()=>void reload()}>Retry</button></div>}
      {notice&&<p role="status" className="board-message">{notice}</p>}
      {board?.owned&&<section className="board-controls">
        <div><VisibilityIcon value={board.visibility}/> <strong>{visibilityLabels[board.visibility]}</strong><button onClick={async()=>{try{await navigator.clipboard.writeText(window.location.href);setNotice('Board link copied. Access rules still apply.');}catch{setNotice('Copy the URL from your address bar.');}}}><Share2 size={15}/> Copy link</button></div>
        {board.visibility==='shared'&&<form onSubmit={e=>{e.preventDefault();void action({op:'invite',id,username:invite},'Invitation saved.');setInvite('');}}><input placeholder="Registered username" aria-label="Invite member username" value={invite} onChange={e=>setInvite(e.target.value)}/><button disabled={!invite.trim()||saving}>Invite</button></form>}
        {board.visibility==='shared'&&data?.members?.map(m=><div key={m.key}><span>{m.name}</span><button disabled={saving} onClick={()=>void action({op:'uninvite',id,member:m.key})}>Remove access</button></div>)}
        <small>Only your uploads explicitly allowed for this audience are shared. Legacy gallery references stay owner-only.</small>
        <button className="board-danger" disabled={saving} onClick={async()=>{if(window.confirm('Delete this board? The actual media remains in the library.')){try{await boardPost({op:'delete',id});location.href='/gallery/boards';}catch(e){setErr((e as Error).message);}}}}>Delete board</button>
      </section>}
      {busy&&!data&&<div className="board-skeleton" role="status">Loading…</div>}
      {!id&&mode!=='uploads'&&data&&<div className="board-cards">
        {boards.map((b,i)=><a key={b.id} href={'/gallery/boards?id='+b.id} className="board-card"><div className={'board-cover cover-'+i%4}>{b.cover?<img src={b.cover} alt="" loading="lazy"/>:<Folder size={40}/>}<span className="board-cover-badge"><VisibilityIcon value={b.visibility}/></span></div><strong>{b.name}</strong><span>{b.owner} · {visibilityLabels[b.visibility]}</span>{b.description&&<p>{b.description}</p>}</a>)}
        {!boards.length&&<p className="board-empty">No boards yet.{mode==='mine'?' Create a board or import your existing collections.':''}</p>}
      </div>}
      {(id||mode==='uploads')&&data&&<div className="board-media-grid">{items.map((m,i)=><article className="board-media" key={m.id}>
        <button className="board-thumb" onClick={()=>setViewer(i)} aria-label={'View '+m.name} style={{aspectRatio:m.width&&m.height?`${Math.max(.45,Math.min(2.2,m.width/m.height))}`:'4/3'}}>{m.thumb?<img src={m.thumb} loading="lazy" alt=""/>:<div className="board-video-placeholder"><Play size={28}/><span>{m.media}</span></div>}</button><strong title={m.name}>{m.name}</strong>
        {(board?.owned||mode==='uploads')&&<div className="board-item-actions">
          {m.source==='personal'&&<label>Audience<select aria-label={'Visibility for '+m.name} value={m.audience||'private'} disabled={saving} onChange={e=>void action({op:'asset_audience',fileId:m.id,audience:e.target.value})}>{Object.entries(visibilityLabels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>}
          {m.source==='legacy'&&<small>Library reference · owner only</small>}
          {id&&board?.owned&&<button disabled={saving} onClick={()=>void action({op:'remove',id,fileId:m.id},'Removed from board.')}>Remove</button>}
          {!id&&mode==='uploads'&&<select aria-label={'Add '+m.name+' to board'} value="" disabled={saving} onChange={e=>{if(e.target.value)void action({op:'add',id:e.target.value,fileId:m.id},'Added to board.');}}><option value="">Add to board…</option>{mine.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select>}
        </div>}
      </article>)}{!items.length&&<p className="board-empty">No visible media yet. Add an upload or save an item from the gallery.</p>}</div>}
      {data?.nextSkip!=null&&<button className="board-load" disabled={busy} onClick={()=>void reload(true,data.nextSkip!)}>{busy?'Loading…':'Load more'}</button>}
      {form&&<div className="board-overlay"><BoardForm board={form==='edit'?board:undefined} onCancel={()=>setForm(null)} onDone={b=>{setForm(null);if(b)location.href='/gallery/boards?id='+b.id;else void reload();}}/></div>}
      {viewer!==null&&items[viewer]&&<Viewer items={items} index={viewer} onChange={setViewer} onClose={()=>setViewer(null)}/>}
    </section>
  </main>;
}
export default function Page(){return <Suspense fallback={<p>Loading boards…</p>}><Workspace/></Suspense>;}
