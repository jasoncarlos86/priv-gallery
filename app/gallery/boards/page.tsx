'use client';
import { Suspense,useCallback,useEffect,useRef,useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft,Compass,Folder,Globe,Lock,Users,Upload,Plus,Image,Play,Search,MoreHorizontal,Share2,ChevronLeft,ChevronRight,X,Flag,Bookmark,UserPlus,Heart,UserRound,Pin,ScanSearch,Menu,ChevronDown,Bell } from 'lucide-react';
import { boardPost,request,visibilityLabels,fmtBytes,type BoardInfo,type MediaItem,type Usage,type Visibility } from './client';
import BoardUpload from './BoardUpload';
import VisualReview from './VisualReview';
import VideoReview from './VideoReview';
import SavedSearches from './SavedSearches';
import ActivityFeed from './ActivityFeed';
import MediaMetadata from './MediaMetadata';
import Discussion from './Discussion';
import ProfileEditor,{type Profile} from './ProfileEditor';
import './boards.css';

type ResponseData={boards?:BoardInfo[];board?:BoardInfo;items?:MediaItem[];members?:{key:string;name:string;editor:boolean}[];profile?:Profile;nextSkip:number|null;usage?:Usage};
function VisibilityIcon({value}:{value:Visibility}){return value==='private'?<Lock size={14}/>:value==='shared'?<Users size={14}/>:<Globe size={14}/>;}
function BoardForm({board,onDone,onCancel}:{board?:BoardInfo;onDone:(b?:BoardInfo)=>void;onCancel:()=>void}){
  const [name,setName]=useState(board?.name||''),[description,setDescription]=useState(board?.description||''),[visibility,setVisibility]=useState<Visibility>(board?.visibility||'private'),[err,setErr]=useState(''),[busy,setBusy]=useState(false);
  async function save(e:React.FormEvent){e.preventDefault();setBusy(true);setErr('');try{const d=await boardPost<{board?:BoardInfo}>({op:board?'update':'create',id:board?.id,name,description,visibility});onDone(d.board);}catch(e){setErr((e as Error).message);}finally{setBusy(false);}}
  return <form className="board-form" onSubmit={save}><h2>{board?'Edit board':'Create board'}</h2><label>Name<input required maxLength={100} value={name} onChange={e=>setName(e.target.value)}/></label><label>Description<textarea maxLength={1000} value={description} onChange={e=>setDescription(e.target.value)}/></label><label>Visibility<select value={visibility} onChange={e=>setVisibility(e.target.value as Visibility)}>{Object.entries(visibilityLabels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label><p>Community boards are available only to active registered members. Legacy gallery items remain visible only to you and only while you have access.</p>{err&&<p role="alert">{err}</p>}<div className="board-actions"><button type="button" onClick={onCancel}>Cancel</button><button className="board-primary" disabled={busy||!name.trim()}>Save board</button></div></form>;
}
function Viewer({items,index,boardId,onChange,onClose}:{items:MediaItem[];index:number;boardId:string;onChange:(n:number)=>void;onClose:()=>void}){
  const ref=useRef<HTMLDialogElement>(null),it=items[index];
  const [fresh,setFresh]=useState<MediaItem|null>(null),[problem,setProblem]=useState('');
  useEffect(()=>{
    const c=new AbortController();setFresh(null);setProblem('');
    const params=new URLSearchParams({mode:'media',fileId:it.id});const sourceBoard=boardId||it.originBoard;
    if(sourceBoard)params.set('id',sourceBoard);
    request<{items:MediaItem[]}>('/api/boards?'+params,undefined,c.signal).then(d=>{if(!c.signal.aborted){if(!d.items?.[0])setProblem('Media is no longer available.');else setFresh(d.items[0]);}}).catch(e=>{if(!c.signal.aborted)setProblem(e.message);});
    return()=>c.abort();
  },[it.id,it.originBoard,boardId]);useEffect(()=>{const d=ref.current;if(!d)return;d.showModal();return()=>d.close();},[]);
  return <dialog aria-label={'Media viewer: '+it.name} className="board-viewer" ref={ref} onCancel={e=>{e.preventDefault();onClose();}} onKeyDown={e=>{if(e.target instanceof HTMLVideoElement)return;if(e.key==='ArrowLeft'&&index>0)onChange(index-1);if(e.key==='ArrowRight'&&index<items.length-1)onChange(index+1);}}>
    <header><strong>{it.name}</strong><span>{index+1} / {items.length}</span><button aria-label="Close viewer" onClick={onClose}><X/></button></header>
    <div className="board-viewer-content"><button aria-label="Previous" disabled={!index} onClick={()=>onChange(index-1)}><ChevronLeft/></button>
    {problem?<p role="alert">{problem}</p>:!fresh||fresh.id!==it.id?<p role="status">Loading media…</p>:fresh.media==='video'?<video key={fresh.id} controls playsInline preload="metadata" src={fresh.view}/>:fresh.media==='audio'?<audio controls src={fresh.view}/>:<img key={fresh.id} src={fresh.view} alt={fresh.caption||fresh.name}/>}
    <button aria-label="Next" disabled={index===items.length-1} onClick={()=>onChange(index+1)}><ChevronRight/></button></div>
  </dialog>;
}
function Workspace(){
  const p=useSearchParams(),id=p.get('id')||'',mode=p.get('mode')||'mine';
  const isFeed=['discover','foryou','following'].includes(mode),isProfile=mode==='profile'||mode==='myprofile',profileUser=p.get('user')||'';
  const [unread,setUnread]=useState(0);
  useEffect(()=>{const c=new AbortController();const refresh=()=>{if(!document.hidden)request<{unread:number}>('/api/boards/activity?count=1',undefined,c.signal).then(d=>setUnread(d.unread)).catch(()=>{});};refresh();const t=setInterval(refresh,120000);window.addEventListener('board:activity',refresh);return()=>{c.abort();clearInterval(t);window.removeEventListener('board:activity',refresh);};},[]);
  const [navOpen,setNavOpen]=useState(false),[organising,setOrganising]=useState(false),[dragId,setDragId]=useState('');
  const [tag,setTag]=useState(p.get('tag')||''),[tagInput,setTagInput]=useState(p.get('tag')||'');
  const [kind,setKind]=useState(['all','image','video'].includes(p.get('kind')||'')?p.get('kind')!:'all'),[density,setDensity]=useState('balanced'),[review,setReview]=useState(false),[editProfile,setEditProfile]=useState(false);
  const [targets,setTargets]=useState<BoardInfo[]>([]),[pin,setPin]=useState<MediaItem|null>(null),[target,setTarget]=useState('');
  const [data,setData]=useState<ResponseData|null>(null),[mine,setMine]=useState<BoardInfo[]>([]),[query,setQuery]=useState(p.get('q')||''),[search,setSearch]=useState(p.get('q')||''),[busy,setBusy]=useState(false),[err,setErr]=useState(''),[notice,setNotice]=useState(''),[form,setForm]=useState<'new'|'edit'|null>(null),[viewer,setViewer]=useState<number|null>(null),[invite,setInvite]=useState(''),[upload,setUpload]=useState(false),[saving,setSaving]=useState(false);
  const version=useRef(0);
  const reload=useCallback(async(append=false,skip=0,keep=false)=>{
    const seq=++version.current;if(mode==='activity'&&!id){setData(null);setBusy(false);return;}setBusy(true);setErr('');
    if(!append&&!keep)setData(null);
    try{const params=new URLSearchParams({mode,skip:String(skip),q:search,kind,tag});if(id)params.set('id',id);
      if(isProfile)params.set('user',profileUser);
      const d=await request<ResponseData>((!id&&(isFeed||isProfile)?'/api/boards/social?':'/api/boards?')+params);
      if(seq!==version.current)return;
      setData(prev=>append&&prev?{...d,boards:Array.from(new Map([...(prev.boards||[]),...(d.boards||[])].map(b=>[b.id,b])).values()),items:Array.from(new Map([...(prev.items||[]),...(d.items||[])].map(m=>[m.id,m])).values())}:d);
    }catch(e){if(seq===version.current)setErr((e as Error).message);}finally{if(seq===version.current)setBusy(false);}
  },[mode,id,search,isFeed,isProfile,profileUser,kind,tag]);
  const loadMine=useCallback(()=>request<{boards:BoardInfo[]}>('/api/boards?mode=mine&compact=1').then(d=>setMine(d.boards)).catch(()=>{}),[]);
  useEffect(()=>{void reload();void loadMine();setPin(null);setViewer(null);setForm(null);setUpload(false);return()=>{version.current++;};},[reload,loadMine]);
  async function action(b:Record<string,unknown>,success='Updated'){
    setSaving(true);setErr('');setNotice('');
    try{await boardPost(b);setNotice(success);void reload();void loadMine();}catch(e){setErr((e as Error).message);}finally{setSaving(false);}
  }
  const board=data?.board,items=data?.items||[],boards=data?.boards||[],usage=data?.usage;
  const reorder=(source:string,target:string,after:boolean)=>void action({op:'reorder',id,source,target,after},'Board order updated');
  const movable=items.filter(m=>!m.pinned);
  async function social(body:Record<string,unknown>,message:string){setSaving(true);setErr('');try{await request('/api/boards/social',body);setNotice(message);setPin(null);void reload(false,0,true);}catch(e){setErr((e as Error).message);}finally{setSaving(false);}}
  async function openPin(m:MediaItem){setPin(m);setTarget('');setTargets([]);try{const d=await request<{boards:BoardInfo[]}>('/api/boards/social?mode=targets');setTargets(d.boards);}catch(e){setErr((e as Error).message);}}
  const title=board?.name||(isProfile?(data?.profile?.displayName||profileUser||'My profile'):mode==='activity'?'Activity':mode==='foryou'?'For you':mode==='discover'?'Discover':mode==='following'?'Following':mode==='community'?'Explore community':mode==='shared'?'Shared with me':mode==='uploads'?'My uploads':'My boards');
  return <main className="boards-shell">
    <header className="board-mobile-bar"><a href="/gallery"><Image size={22}/> Priv Gallery</a><button aria-expanded={navOpen} aria-controls="board-navigation" onClick={()=>setNavOpen(x=>!x)}>{navOpen?<X size={20}/>:<Menu size={20}/>} {navOpen?'Close':'Menu'}</button></header>
    <aside id="board-navigation" className={'boards-nav'+(navOpen?' mobile-open':'')}><a href="/gallery" className="boards-brand"><Image size={23}/> Priv Gallery</a><a className="boards-back" href="/gallery"><ArrowLeft size={16}/> Back to gallery</a><button className="board-primary" onClick={()=>setForm('new')}><Plus size={18}/> Create board</button>
      <span className="boards-label">Discover</span><a href="/gallery/boards?mode=foryou" aria-current={!id&&mode==='foryou'?'page':undefined}><Compass size={17}/> For you</a><a href="/gallery/boards?mode=discover" aria-current={!id&&mode==='discover'?'page':undefined}><Image size={17}/> Discover media</a><a href="/gallery/boards?mode=following" aria-current={!id&&mode==='following'?'page':undefined}><Heart size={17}/> Following</a><a href="/gallery/boards?mode=community" aria-current={!id&&mode==='community'?'page':undefined}><Globe size={17}/> Community</a>
      <span className="boards-label">My library</span><a href="/gallery/boards?mode=activity" aria-current={mode==='activity'?'page':undefined}><Bell size={17}/> Activity {unread>0&&<span className="activity-count" aria-label={unread+' unread'}>{unread}</span>}</a><a href="/gallery/boards?mode=myprofile" aria-current={mode==='myprofile'?'page':undefined}><UserRound size={17}/> My profile</a><a href="/gallery/boards?mode=uploads" aria-current={!id&&mode==='uploads'?'page':undefined}><Upload size={17}/> My uploads</a><a href="/gallery/boards" aria-current={!id&&mode==='mine'?'page':undefined}><Folder size={17}/> My boards</a><a href="/gallery/boards?mode=shared" aria-current={!id&&mode==='shared'?'page':undefined}><Users size={17}/> Shared with me</a>
      {mine.length>0&&<><span className="boards-label">Your boards</span>{mine.map(b=><a key={b.id} href={'/gallery/boards?id='+b.id} aria-current={b.id===id?'page':undefined}><VisibilityIcon value={b.visibility}/><span>{b.name}</span></a>)}</>}
    </aside>
    <section className="boards-content">
      <header className="boards-header"><div><h1>{title}</h1>{board?<p>{board.description||visibilityLabels[board.visibility]+' · '+board.owner}</p>:<p>{mode==='activity'?'Likes, comments and board invitations.':mode==='foryou'?'Personalised gallery picks and community uploads.':mode==='discover'?'Images and videos published by members.':mode==='following'?'New media from members and boards you follow.':isProfile?'Community boards':mode==='community'?'Discover boards published by registered members.':mode==='uploads'?'Your personal media library. Uploads are private by default.':mode==='shared'?'Boards you have been invited to view.':'Organise images and videos without duplicating files.'}</p>}</div><div className="board-actions">
        {data?.profile?.self&&<button onClick={()=>setEditProfile(x=>!x)}>{editProfile?'Close editor':'Edit profile'}</button>}
        {data?.profile&&!data.profile.self&&<button className="board-primary" disabled={saving} onClick={()=>void social({op:data.profile!.following?'unfollow':'follow',username:data.profile!.username},data.profile!.following?'Unfollowed':'Following member')}><UserPlus size={16}/>{data.profile.following?'Unfollow':'Follow'}</button>}
        {board?.owned&&<><button aria-pressed={organising} onClick={()=>setOrganising(x=>!x)}>{organising?'Done organising':'Organise'}</button><button onClick={()=>setForm('edit')}><MoreHorizontal size={16}/> Edit board</button><a className="board-button" href={'/gallery/boards?mode=uploads&target='+board.id}><Upload size={16}/> Upload</a></>}
        {!id&&mode==='uploads'&&<button onClick={()=>setReview(x=>!x)}><ScanSearch size={16}/> {review?'Close review':'Duplicate review'}</button>}
        {!id&&mode==='uploads'&&<button className="board-primary" onClick={()=>setUpload(x=>!x)}><Upload size={16}/> Upload media</button>}
        {!id&&mode==='mine'&&<button onClick={()=>void action({op:'import_collections'},'Existing collections imported as private boards.')} disabled={saving}>Import collections</button>}
        {board&&!board.owned&&board.visibility==='community'&&<button disabled={saving} onClick={()=>void social({op:board.following?'unfollow_board':'follow_board',id:board.id},board.following?'Board unfollowed':'Following board')}><Heart size={16}/>{board.following?'Unfollow board':'Follow board'}</button>}
        {board&&!board.owned&&<a className="board-button" href={'/gallery/boards?mode=profile&user='+encodeURIComponent(board.owner)}>View creator</a>}
        {board&&!board.owned&&<button onClick={()=>{const reason=window.prompt('Why are you reporting this board?');if(reason?.trim())void action({op:'report',id:board.id,reason},'Report sent.');}}><Flag size={16}/> Report</button>}
      </div></header>
      {data?.profile&&<section className="profile-summary"><div className="profile-avatar">{data.profile.displayName.slice(0,1).toUpperCase()}</div><div><strong>{data.profile.displayName}</strong><span>@{data.profile.username}</span>{data.profile.bio&&<p>{data.profile.bio}</p>}</div></section>}
      {data?.profile?.self&&editProfile&&<ProfileEditor profile={data.profile} onDone={()=>{setEditProfile(false);void reload(false,0,true);}}/>}
      {review&&mode==='uploads'&&<><VisualReview/><VisualReview video/><VideoReview/></>}
      {mode==='activity'&&!id&&<ActivityFeed/>}
      {(mode==='community'||isFeed||mode==='uploads')&&!id&&<form className="boards-search" onSubmit={e=>{e.preventDefault();setSearch(query);setTag(tagInput.trim().toLowerCase());}}><Search size={18}/><input aria-label="Search discovery" placeholder={isFeed||mode==='uploads'?"Search captions, tags or media":"Search boards"} value={query} onChange={e=>setQuery(e.target.value)}/>{mode!=='community'&&<input aria-label="Exact tag filter" placeholder="Filter by tag" value={tagInput} onChange={e=>setTagInput(e.target.value)} maxLength={40}/>}<button>Search</button></form>}
      {!id&&(isFeed||mode==='uploads')&&<SavedSearches mode={mode} kind={kind} query={search} tag={tag}/>}
      {(id||isFeed||mode==='uploads')&&<div className="board-view-tools">{(isFeed||mode==='uploads')&&<div className="board-filter" aria-label="Filter media">{[['all','All'],['image','Images'],['video','Videos']].map(([k,l])=><button key={k} aria-pressed={kind===k} onClick={()=>{setKind(k);setViewer(null);}}>{l}</button>)}</div>}<label>Layout <select value={density} onChange={e=>setDensity(e.target.value)}><option value="compact">Compact</option><option value="balanced">Balanced</option><option value="large">Large</option></select></label></div>}
      {mode==='uploads'&&!id&&usage&&(upload||p.has('target')||(!search&&!tag&&kind==='all'&&items.length===0))&&<BoardUpload boards={mine} usage={usage} initial={p.get('target')||undefined} onDone={()=>void reload(false,0,true)}/>}
      {err&&<div className="board-message" role="alert">{err} <button onClick={()=>void reload()}>Retry</button></div>}
      {notice&&<p role="status" className="board-message">{notice}</p>}
      {board?.owned&&<section className="board-controls">
        <div><VisibilityIcon value={board.visibility}/> <strong>{visibilityLabels[board.visibility]}</strong><button onClick={async()=>{try{await navigator.clipboard.writeText(window.location.href);setNotice('Board link copied. Access rules still apply.');}catch{setNotice('Copy the URL from your address bar.');}}}><Share2 size={15}/> Copy link</button></div>
        {board.visibility==='shared'&&<form onSubmit={e=>{e.preventDefault();void action({op:'invite',id,username:invite},'Invitation saved.');setInvite('');}}><input placeholder="Registered username" aria-label="Invite member username" value={invite} onChange={e=>setInvite(e.target.value)}/><button disabled={!invite.trim()||saving}>Invite</button></form>}
        {board.visibility==='shared'&&data?.members?.map(m=><div key={m.key}><span>{m.name}</span><button disabled={saving} onClick={()=>void social({op:'editor',id,member:m.key,editor:!m.editor},'Invitation updated')}>{m.editor?'Editor · make viewer':'Viewer · make editor'}</button><button disabled={saving} onClick={()=>void action({op:'uninvite',id,member:m.key})}>Remove access</button></div>)}
        <small>Editors may save published community media, but cannot edit settings or invite others. Legacy references stay owner-only.</small>
        <button className="board-danger" disabled={saving} onClick={async()=>{if(window.confirm('Delete this board? The actual media remains in the library.')){try{await boardPost({op:'delete',id});location.href='/gallery/boards';}catch(e){setErr((e as Error).message);}}}}>Delete board</button>
      </section>}
      {board?.visibility==='community'&&<Discussion key={board.id} id={board.id}/>}
      {board?.owned&&organising&&<p className="board-message">Drag unpinned media onto another item to move it before that item. Or use Earlier / Later. Pinned items stay at the top.</p>}
      {busy&&!data&&<div className="board-skeleton" role="status">Loading…</div>}
      {!id&&mode!=='uploads'&&mode!=='activity'&&!isFeed&&data&&<div className="board-cards">
        {boards.map((b,i)=><a key={b.id} href={'/gallery/boards?id='+b.id} className="board-card"><div className={'board-cover cover-'+i%4}>{b.cover?<img src={b.cover} alt="" loading="lazy"/>:<Folder size={40}/>}<span className="board-cover-badge"><VisibilityIcon value={b.visibility}/></span></div><strong>{b.name}</strong><span>{b.owner} · {visibilityLabels[b.visibility]}</span>{b.description&&<p>{b.description}</p>}</a>)}
        {!boards.length&&<p className="board-empty">No boards yet.{mode==='mine'?' Create a board or import your existing collections.':''}</p>}
      </div>}
      {(id||mode==='uploads'||isFeed)&&data&&<div className={'board-media-grid density-'+density}>{items.map((m,i)=><article className={'board-media'+(organising&&board?.owned&&!m.pinned?' is-organising':'')+(dragId===m.id?' is-dragging':'')} key={m.id} draggable={organising&&!!board?.owned&&!m.pinned&&!saving} onDragStart={e=>{if(!organising||m.pinned)return;setDragId(m.id);e.dataTransfer.setData('text/plain',m.id);e.dataTransfer.effectAllowed='move';}} onDragEnd={()=>setDragId('')} onDragOver={e=>{if(organising&&dragId&&!m.pinned&&dragId!==m.id)e.preventDefault();}} onDrop={e=>{e.preventDefault();if(organising&&dragId&&!m.pinned&&dragId!==m.id&&!saving)reorder(dragId,m.id,false);setDragId('');}}>
        <button className="board-thumb" onClick={()=>setViewer(i)} aria-label={'View '+m.name} title={m.name} style={{aspectRatio:m.width&&m.height?`${Math.max(.45,Math.min(2.2,m.width/m.height))}`:'4/3'}}>{m.thumb?<img key={m.thumb} src={m.thumb} loading="lazy" alt="" onError={e=>{e.currentTarget.style.visibility='hidden';}}/>:<div className="board-video-placeholder"><Play size={28}/><span>{m.media}</span></div>}{m.media==='video'&&m.thumb&&<span className="media-play"><Play size={20}/></span>}</button><strong title={m.name}>{m.name}</strong>
        {m.caption&&<p className="media-caption">{m.caption}</p>}{!!m.tags?.length&&<div className="media-tags">{m.tags.map(t=><a key={t} href={'/gallery/boards?mode='+(m.ownAsset!==false&&m.source==='personal'&&!m.originBoard?'uploads':'discover')+'&tag='+encodeURIComponent(t)}>{t}</a>)}</div>}
        {m.creator&&<a className="board-creator" href={'/gallery/boards?mode=profile&user='+encodeURIComponent(m.creator)}>{m.creator}</a>}
        {board?.owned&&organising&&!m.pinned&&<div className="board-reorder-buttons"><button disabled={saving||movable[0]?.id===m.id} onClick={()=>{const at=movable.findIndex(x=>x.id===m.id);if(at>0)reorder(m.id,movable[at-1].id,false);}}>↑ Earlier</button><button disabled={saving||movable.at(-1)?.id===m.id} onClick={()=>{const at=movable.findIndex(x=>x.id===m.id);if(at>=0&&at<movable.length-1)reorder(m.id,movable[at+1].id,true);}}>↓ Later</button></div>}
        {m.pinned&&<small className="board-reason"><Pin size={12}/> Pinned</small>}
        {m.reason&&<small className="board-reason">{m.reason}</small>}
        {m.originBoard&&<button className="board-pin" disabled={saving} onClick={()=>void openPin(m)}><Bookmark size={14}/> Save</button>}
        {isFeed&&m.source==='legacy'&&<button className="board-pin" disabled={saving} onClick={()=>void openPin(m)}><Bookmark size={14}/> Save privately</button>}
        {!board?.owned&&m.canRemove&&id&&<button disabled={saving} onClick={()=>void social({op:'remove_repin',id,fileId:m.id},'Removed')}>Remove my save</button>}
        {(board?.owned||mode==='uploads')&&<details className="board-item-menu"><summary>Manage media <ChevronDown size={16}/></summary><div className="board-item-actions">
          {m.source==='personal'&&m.ownAsset!==false&&<label>Audience<select aria-label={'Visibility for '+m.name} value={m.audience||'private'} disabled={saving} onChange={e=>void action({op:'asset_audience',fileId:m.id,audience:e.target.value})}>{Object.entries(visibilityLabels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>}
          {m.source==='personal'&&m.ownAsset!==false&&<MediaMetadata item={m} onSave={()=>void reload(false,0,true)}/>}
          {m.source==='legacy'&&<small>Library reference · owner only</small>}
          {id&&board?.owned&&<div className="board-organise"><button disabled={saving} onClick={()=>void action({op:'pin_item',id,fileId:m.id,pinned:!m.pinned},m.pinned?'Unpinned':'Pinned to top')}><Pin size={13}/>{m.pinned?'Unpin':'Pin to top'}</button>{m.media==='image'&&(!m.originBoard||m.originBoard===id)&&m.ownAsset!==false&&<button disabled={saving} onClick={()=>void action({op:'cover',id,fileId:board.coverFileId===m.id?null:m.id},'Cover updated')}>{board.coverFileId===m.id?'Clear cover':'Set cover'}</button>}</div>}
          {id&&board?.owned&&<button disabled={saving} onClick={()=>void action({op:'remove',id,fileId:m.id},'Removed from board.')}>Remove</button>}
          {!id&&mode==='uploads'&&<select aria-label={'Add '+m.name+' to board'} value="" disabled={saving} onChange={e=>{if(e.target.value)void action({op:'add',id:e.target.value,fileId:m.id},'Added to board.');}}><option value="">Add to board…</option>{mine.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select>}
        </div></details>}
      </article>)}{!items.length&&<p className="board-empty">No matching media. Clear filters or add an upload.</p>}</div>}
      {data?.nextSkip!=null&&<button className="board-load" disabled={busy} onClick={()=>void reload(true,data.nextSkip!)}>{busy?'Loading…':'Load more'}</button>}
      {pin&&<div className="board-overlay"><section className="board-form" role="dialog" aria-modal="true" aria-label="Save media"><h2>Save to board</h2><p>{pin.name}</p><select aria-label="Destination board" value={target} onChange={e=>setTarget(e.target.value)}><option value="">Choose board</option>{targets.filter(b=>b.id!==pin.originBoard&&(pin.source!=='legacy'||b.owned)).map(b=><option key={b.id} value={b.id}>{b.name}{b.owned?'':' · collaborative'}</option>)}</select>{!targets.length&&<p>No eligible boards. Create a board first.</p>}{err&&<p role="alert">{err}</p>}<div className="board-actions"><button onClick={()=>setPin(null)}>Cancel</button><button className="board-primary" disabled={!target||saving} onClick={async()=>{if(pin.source==='legacy'){try{await boardPost({op:'add',id:target,fileId:pin.id});setPin(null);setNotice('Saved as an owner-only reference.');}catch(e){setErr((e as Error).message);}}else void social({op:'repin',id:target,fileId:pin.id,originBoard:pin.originBoard},'Saved to board');}}>Save</button></div></section></div>}
      {form&&<div className="board-overlay"><BoardForm board={form==='edit'?board:undefined} onCancel={()=>setForm(null)} onDone={b=>{setForm(null);if(b)location.href='/gallery/boards?id='+b.id;else void reload();}}/></div>}
      {viewer!==null&&items[viewer]&&<Viewer items={items} index={viewer} boardId={id} onChange={setViewer} onClose={()=>setViewer(null)}/>}
    </section>
  </main>;
}
export default function Page(){return <Suspense fallback={<p>Loading boards…</p>}><Workspace/></Suspense>;}
