'use client';
import { Suspense,useCallback,useEffect,useRef,useState } from 'react';
import { useSearchParams } from 'next/navigation';
import * as Popover from '@radix-ui/react-popover';
import { ArrowLeft,Compass,Folder,Globe,Lock,Users,Upload,Plus,Image,Play,Search,MoreHorizontal,Share2,ChevronLeft,ChevronRight,X,Flag,UserPlus,Heart,UserRound,Pin,ScanSearch,Bell,GripVertical,Settings2,Pencil,Trash2 } from 'lucide-react';
import Rail from '../../components/Rail';
import Tour from '../../components/Tour';
import { useStep } from '../../components/useStep';
import { prettyName } from '../types';
import { boardsTour } from './tourSteps';
import { boardPost,request,visibilityLabels,visibilityNotes,type BoardInfo,type MediaItem,type Usage,type Visibility } from './client';
import BoardUpload from './BoardUpload';
import VisualReview from './VisualReview';
import VideoReview from './VideoReview';
import SavedSearches from './SavedSearches';
import ActivityFeed from './ActivityFeed';
import MediaMetadata from './MediaMetadata';
import Discussion from './Discussion';
import ProfileEditor,{type Profile} from './ProfileEditor';
import '../gallery-refresh.css';
import '../tile.css';
import '../save.css';
import './boards.css';

type ResponseData={boards?:BoardInfo[];board?:BoardInfo;items?:MediaItem[];members?:{key:string;name:string;editor:boolean}[];profile?:Profile;nextSkip:number|null;usage?:Usage};
function VisibilityIcon({value,size=15}:{value:Visibility;size?:number}){return value==='private'?<Lock size={size}/>:value==='shared'?<Users size={size}/>:<Globe size={size}/>;}
function BoardForm({board,onDone,onCancel}:{board?:BoardInfo;onDone:(b?:BoardInfo)=>void;onCancel:()=>void}){
  const [name,setName]=useState(board?.name||''),[description,setDescription]=useState(board?.description||''),[visibility,setVisibility]=useState<Visibility>(board?.visibility||'private'),[err,setErr]=useState(''),[busy,setBusy]=useState(false);
  async function save(e:React.FormEvent){e.preventDefault();setBusy(true);setErr('');try{const d=await boardPost<{board?:BoardInfo}>({op:board?'update':'create',id:board?.id,name,description,visibility});onDone(d.board);}catch(e){setErr((e as Error).message);}finally{setBusy(false);}}
  return <form className="gm-sheet board-form" role="dialog" aria-modal="true" aria-label={board?'Edit board':'New board'} onSubmit={save} onClick={e=>e.stopPropagation()}>
    <h3>{board?'Edit board':'New board'}</h3>
    <div className="field"><label htmlFor="bf-name">Name</label><input id="bf-name" autoFocus required maxLength={100} value={name} onChange={e=>setName(e.target.value)} placeholder="Places to go, blue things, the new kitchen…"/></div>
    <div className="field"><label htmlFor="bf-about">What is it about? <span className="muted">Optional</span></label><textarea id="bf-about" maxLength={1000} value={description} onChange={e=>setDescription(e.target.value)}/></div>
    <div className="see-cards">{(Object.keys(visibilityLabels) as Visibility[]).map(v=><button key={v} type="button" aria-pressed={visibility===v} onClick={()=>setVisibility(v)}><VisibilityIcon value={v} size={22}/><b>{visibilityLabels[v]}</b><small>{visibilityNotes[v]}</small></button>)}</div>
    {err&&<p className="gm-err" role="alert">{err}</p>}
    <div className="gm-acts"><button type="button" className="btn" onClick={onCancel}>Cancel</button><button className="btn btn-primary" disabled={busy||!name.trim()}>{board?'Save changes':'Create board'}</button></div>
  </form>;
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
    <header><strong>{prettyName(it.name)}</strong><span>{index+1} of {items.length}</span><button className="icon-btn" aria-label="Close" onClick={onClose}><X/></button></header>
    <div className="board-viewer-content"><button className="icon-btn" aria-label="Previous" disabled={!index} onClick={()=>onChange(index-1)}><ChevronLeft/></button>
    {problem?<p role="alert">{problem}</p>:!fresh||fresh.id!==it.id?<p role="status">Loading media…</p>:fresh.media==='video'?<video key={fresh.id} controls playsInline preload="metadata" src={fresh.view}/>:fresh.media==='audio'?<audio controls src={fresh.view}/>:<img key={fresh.id} src={fresh.view} alt={fresh.caption||fresh.name}/>}
    <button className="icon-btn" aria-label="Next" disabled={index===items.length-1} onClick={()=>onChange(index+1)}><ChevronRight/></button></div>
  </dialog>;
}
function Workspace(){
  const p=useSearchParams(),id=p.get('id')||'',mode=p.get('mode')||'mine';
  const isFeed=['discover','foryou','following'].includes(mode),isProfile=mode==='profile'||mode==='myprofile',profileUser=p.get('user')||'';
  const [unread,setUnread]=useState(0);
  useEffect(()=>{const c=new AbortController();const refresh=()=>{if(!document.hidden)request<{unread:number}>('/api/boards/activity?count=1',undefined,c.signal).then(d=>setUnread(d.unread)).catch(()=>{});};refresh();const t=setInterval(refresh,120000);window.addEventListener('board:activity',refresh);return()=>{c.abort();clearInterval(t);window.removeEventListener('board:activity',refresh);};},[]);
  const [settings,setSettings]=useState(false),[organising,setOrganising]=useState(false),[dragId,setDragId]=useState('');
  const [tag,setTag]=useState(p.get('tag')||''),[tagInput,setTagInput]=useState(p.get('tag')||'');
  const [kind,setKind]=useState(['all','image','video'].includes(p.get('kind')||'')?p.get('kind')!:'all'),[review,setReview]=useState(false),[editProfile,setEditProfile]=useState(false);
  const [targets,setTargets]=useState<BoardInfo[]>([]),[pin,setPin]=useState<MediaItem|null>(null);
  const [data,setData]=useState<ResponseData|null>(null),[mine,setMine]=useState<BoardInfo[]>([]),[query,setQuery]=useState(p.get('q')||''),[search,setSearch]=useState(p.get('q')||''),[busy,setBusy]=useState(false),[err,setErr]=useState(''),[notice,setNotice]=useState(''),[form,setForm]=useState<'new'|'edit'|null>(p.get('new')==='1'?'new':null),[viewer,setViewer]=useState<number|null>(null),[invite,setInvite]=useState(''),[upload,setUpload]=useState(p.get('upload')==='1'),[saving,setSaving]=useState(false);
  const version=useRef(0);
  useStep(id?(data?.board?(data.board.owned?'myboard':'communityboard'):null):isFeed||isProfile?'community':'myboards');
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
  useEffect(()=>{void reload();void loadMine();setPin(null);setViewer(null);return()=>{version.current++;};},[reload,loadMine]);
  async function action(b:Record<string,unknown>,success='Updated'){
    setSaving(true);setErr('');setNotice('');
    try{await boardPost(b);setNotice(success);void reload();void loadMine();}catch(e){setErr((e as Error).message);}finally{setSaving(false);}
  }
  const board=data?.board,items=data?.items||[],boards=data?.boards||[],usage=data?.usage;
  const reorder=(source:string,target:string,after:boolean)=>void action({op:'reorder',id,source,target,after},'Board order updated');
  const movable=items.filter(m=>!m.pinned);
  async function social(body:Record<string,unknown>,message:string){setSaving(true);setErr('');try{await request('/api/boards/social',body);setNotice(message);setPin(null);void reload(false,0,true);}catch(e){setErr((e as Error).message);}finally{setSaving(false);}}
  async function openPin(m:MediaItem){setPin(m);setTargets([]);try{const d=await request<{boards:BoardInfo[]}>('/api/boards/social?mode=targets');setTargets(d.boards);}catch(e){setErr((e as Error).message);}}
  async function savePin(m:MediaItem,to:string){
    if(m.source!=='legacy'){void social({op:'repin',id:to,fileId:m.id,originBoard:m.originBoard},'Saved to your board');return;}
    setSaving(true);
    try{await boardPost({op:'add',id:to,fileId:m.id});setPin(null);setNotice('Saved to your board');}catch(e){setErr((e as Error).message);setPin(null);}finally{setSaving(false);}
  }
  useEffect(()=>{if(!notice)return;const t=setTimeout(()=>setNotice(''),3500);return()=>clearTimeout(t);},[notice]);
  useEffect(()=>{if(!pin&&!form)return;const k=(e:KeyboardEvent)=>{if(e.key==='Escape'){setPin(null);setForm(null);}};window.addEventListener('keydown',k);return()=>window.removeEventListener('keydown',k);},[pin,form]);
  const title=board?.name||(isProfile?(data?.profile?.displayName||profileUser||'My profile'):mode==='activity'?'Activity':mode==='foryou'?'For you':mode==='discover'?'Discover':mode==='following'?'Following':mode==='community'?'Community':mode==='shared'?'Shared with me':mode==='uploads'?'My uploads':'My boards');
  const quiet=(m:string)=>!id&&mode===m;
  const lead=board?(board.description||(board.owned?'':`By ${board.owner}`)):({
    activity:'Likes, comments and invitations to boards.',foryou:'Picks from the gallery’s boards, mixed with what members publish.',discover:'Pictures and videos members have published.',
    following:'The latest from people and boards you follow.',community:'Boards members have made public to each other.',uploads:'Pictures you added. Only you can see them until you share.',
    shared:'Boards someone invited you to.',mine:'Collect by idea. One picture can live on many boards.'} as Record<string,string>)[mode]||'';
  const tab=(m:string,label:string,Icon:typeof Compass,extra?:React.ReactNode)=><a className="chip" href={'/gallery/boards'+(m==='mine'?'':'?mode='+m)} aria-current={quiet(m)?'page':undefined}><Icon size={17}/> {label}{extra}</a>;
  const canOrganise=!!board?.owned&&organising;
  return <div className="with-rail">
  <Rail spot={isFeed||mode==='community'?'explore':mode==='activity'?'activity':'boards'} onTour={()=>window.dispatchEvent(new Event('gallery:tour'))}/>
  <main className="boards">
    <nav className="boards-tabs" aria-label="Boards" data-tour="board-tabs">
      <a className="chip" href="/gallery"><Image size={17}/> Gallery boards</a>{tab('mine','My boards',Folder)}{tab('uploads','My uploads',Upload)}{tab('shared','Shared with me',Users)}
      <i aria-hidden/>
      {tab('foryou','For you',Compass)}{tab('discover','Discover',Image)}{tab('following','Following',Heart)}{tab('community','Community',Globe)}
      <i aria-hidden/>
      {tab('activity','Activity',Bell,unread>0&&<span className="dot" aria-label={unread+' unread'}>{unread}</span>)}{tab('myprofile','My profile',UserRound)}
    </nav>
    <header className="boards-head">
      <div>
        {id&&<a className="boards-up" href={board&&!board.owned&&board.visibility==='community'?'/gallery/boards?mode=community':'/gallery/boards'}><ArrowLeft size={18}/> All boards</a>}
        <h1>{title}</h1>
        {lead&&<p>{lead}</p>}
        {board&&<p className="boards-who"><VisibilityIcon value={board.visibility}/> {visibilityLabels[board.visibility]}{!!data?.members?.length&&<> · {data.members.length} {data.members.length===1?'person':'people'} invited</>}</p>}
      </div>
      <div className="board-actions">
        {data?.profile?.self&&<button className="btn" onClick={()=>setEditProfile(x=>!x)}>{editProfile?'Close':'Edit profile'}</button>}
        {data?.profile&&!data.profile.self&&<button className="btn btn-primary" disabled={saving} onClick={()=>void social({op:data.profile!.following?'unfollow':'follow',username:data.profile!.username},data.profile!.following?'Unfollowed':'Following '+data.profile!.displayName)}><UserPlus size={18}/>{data.profile.following?'Unfollow':'Follow'}</button>}
        {board?.owned&&<><a className="btn btn-primary" href={'/gallery/boards?mode=uploads&target='+board.id}><Upload size={18}/> Add pictures</a><button className="btn" aria-pressed={organising} onClick={()=>setOrganising(x=>!x)}><GripVertical size={18}/> {organising?'Done':'Arrange'}</button><button className="btn" onClick={()=>setSettings(x=>!x)} aria-expanded={settings}><Settings2 size={18}/> Share and settings</button></>}
        {quiet('uploads')&&<><button className="btn btn-primary" data-tour="board-upload" onClick={()=>setUpload(x=>!x)}><Upload size={18}/> Upload</button><button className="btn" onClick={()=>setReview(x=>!x)} aria-pressed={review}><ScanSearch size={18}/> Find duplicates</button></>}
        {quiet('mine')&&<><button className="btn btn-primary" data-tour="new-board" onClick={()=>setForm('new')}><Plus size={18}/> New board</button><button className="btn" onClick={()=>void action({op:'import_collections'},'Your lists are now private boards too.')} disabled={saving}>Turn my lists into boards</button></>}
        {board&&!board.owned&&board.visibility==='community'&&<button className="btn btn-primary" disabled={saving} onClick={()=>void social({op:board.following?'unfollow_board':'follow_board',id:board.id},board.following?'Unfollowed':'Following this board')}><Heart size={18}/>{board.following?'Unfollow':'Follow'}</button>}
        {board&&!board.owned&&<a className="btn" href={'/gallery/boards?mode=profile&user='+encodeURIComponent(board.owner)}><UserRound size={18}/> {board.owner}</a>}
        {board&&!board.owned&&<button className="btn" onClick={()=>{const reason=window.prompt('What is wrong with this board?');if(reason?.trim())void action({op:'report',id:board.id,reason},'Thank you. The admin will look at it.');}}><Flag size={18}/> Report</button>}
      </div>
    </header>
    {err&&<div className="board-message bad" role="alert">{err} <button className="btn" onClick={()=>void reload()}>Try again</button></div>}
    {data?.profile&&<section className="profile-summary"><div className="profile-avatar">{data.profile.displayName.slice(0,1).toUpperCase()}</div><div><strong>{data.profile.displayName}</strong><span>@{data.profile.username}</span>{data.profile.bio&&<p>{data.profile.bio}</p>}</div></section>}
    {data?.profile?.self&&editProfile&&<ProfileEditor profile={data.profile} onDone={()=>{setEditProfile(false);void reload(false,0,true);}}/>}
    {review&&mode==='uploads'&&<><VisualReview/><VisualReview video/><VideoReview/></>}
    {mode==='activity'&&!id&&<ActivityFeed/>}

    {board?.owned&&settings&&<section className="board-controls">
      <h2>Who can see this board</h2>
      <div className="see-cards">{(Object.keys(visibilityLabels) as Visibility[]).map(v=><button key={v} type="button" aria-pressed={board.visibility===v} disabled={saving} onClick={()=>void action({op:'update',id,name:board.name,description:board.description,visibility:v},'Now visible to: '+visibilityLabels[v].toLowerCase())}><VisibilityIcon value={v} size={22}/><b>{visibilityLabels[v]}</b><small>{visibilityNotes[v]}</small></button>)}</div>
      {board.visibility==='shared'&&<div className="board-people">
        <form onSubmit={e=>{e.preventDefault();void action({op:'invite',id,username:invite},invite+' can see this board now.');setInvite('');}}><input className="sort" placeholder="Member’s username" aria-label="Member’s username" value={invite} onChange={e=>setInvite(e.target.value)}/><button className="btn btn-primary" disabled={!invite.trim()||saving}>Invite</button></form>
        {data?.members?.map(m=><div key={m.key}><span className="avatar">{m.name.slice(0,1).toUpperCase()}</span><b>{m.name}</b><select className="sort" aria-label={'What '+m.name+' can do'} value={m.editor?'edit':'view'} disabled={saving} onChange={e=>void social({op:'editor',id,member:m.key,editor:e.target.value==='edit'},'Updated')}><option value="view">Can look</option><option value="edit">Can add published pictures</option></select><button className="btn" disabled={saving} onClick={()=>void action({op:'uninvite',id,member:m.key},m.name+' was removed.')}>Remove</button></div>)}
      </div>}
      <p className="muted">Pictures saved from the gallery stay visible only to you, whatever you choose here. Your own uploads follow their own setting.</p>
      <div className="board-actions"><button className="btn" onClick={()=>setForm('edit')}><Pencil size={17}/> Rename or describe</button><button className="btn" onClick={async()=>{try{await navigator.clipboard.writeText(window.location.href);setNotice('Link copied. Only people allowed above can open it.');}catch{setNotice('Copy the address from your browser.');}}}><Share2 size={17}/> Copy link</button><button className="btn btn-danger" disabled={saving} onClick={async()=>{if(window.confirm('Delete “'+board.name+'”? The pictures themselves stay in the gallery.')){try{await boardPost({op:'delete',id});location.href='/gallery/boards';}catch(e){setErr((e as Error).message);}}}}><Trash2 size={17}/> Delete board</button></div>
    </section>}

    {(mode==='community'||isFeed||mode==='uploads')&&!id&&<div className="boards-find">
      <form onSubmit={e=>{e.preventDefault();setSearch(query);setTag(tagInput.trim().toLowerCase());}}><Search size={20}/><input type="search" aria-label="Search" placeholder={mode==='community'?'Search boards':'Search names, captions and tags'} value={query} onChange={e=>setQuery(e.target.value)}/>{mode!=='community'&&<input aria-label="Exact tag" placeholder="#tag" value={tagInput} onChange={e=>setTagInput(e.target.value.replace(/^#/,''))} maxLength={40}/>}<button className="btn">Search</button></form>
      {(isFeed||mode==='uploads')&&<div className="seg" role="group" aria-label="Show">{[['all','All'],['image','Images'],['video','Videos']].map(([k,l])=><button key={k} aria-pressed={kind===k} onClick={()=>{setKind(k);setViewer(null);}}>{l}</button>)}</div>}
    </div>}
    {!id&&(isFeed||mode==='uploads')&&<SavedSearches mode={mode} kind={kind} query={search} tag={tag}/>}
    {mode==='uploads'&&!id&&usage&&(upload||p.has('target')||(!search&&!tag&&kind==='all'&&items.length===0))&&<BoardUpload boards={mine} usage={usage} initial={p.get('target')||undefined} onDone={()=>void reload(false,0,true)}/>}
    {canOrganise&&<p className="board-message">Drag a picture onto another to put it in front, or use the arrows. Pinned pictures stay first.</p>}
    {busy&&!data&&<div className="feed-skeleton" role="status" aria-label="Loading">{Array.from({length:10},(_,i)=><span key={i}/>)}</div>}

    {!id&&mode!=='uploads'&&mode!=='activity'&&!isFeed&&data&&<div className="board-cards" data-tour="board-cards">
      {boards.map(b=><a key={b.id} href={'/gallery/boards?id='+b.id} className="board-card"><span className="board-cover">{b.cover?<img src={b.cover} alt="" loading="lazy"/>:<Folder size={34}/>}<i title={visibilityLabels[b.visibility]}><VisibilityIcon value={b.visibility}/></i></span><b>{b.name}</b><small>{b.owned?visibilityLabels[b.visibility]:'By '+b.owner}</small></a>)}
      {mode==='mine'&&<button type="button" className="board-card new" onClick={()=>setForm('new')}><span className="board-cover"><Plus size={36}/></span><b>New board</b><small>{boards.length?'':'Start with an idea: a trip, a colour, a room'}</small></button>}
      {!boards.length&&mode!=='mine'&&<div className="gallery-empty"><Folder size={32}/><h2>No boards here yet</h2><p>{mode==='shared'?'When someone invites you to a board, it shows up here.':mode==='community'?'Publish one of yours to get things going.':'Published boards show up here.'}</p></div>}
    </div>}

    {(id||mode==='uploads'||isFeed)&&data&&<div className="board-pins">{items.map((m,i)=><article className={'pin'+(canOrganise&&!m.pinned?' is-organising':'')+(dragId===m.id?' is-dragging':'')} key={m.id} draggable={canOrganise&&!m.pinned&&!saving} onDragStart={e=>{if(!organising||m.pinned)return;setDragId(m.id);e.dataTransfer.setData('text/plain',m.id);e.dataTransfer.effectAllowed='move';}} onDragEnd={()=>setDragId('')} onDragOver={e=>{if(organising&&dragId&&!m.pinned&&dragId!==m.id)e.preventDefault();}} onDrop={e=>{e.preventDefault();if(organising&&dragId&&!m.pinned&&dragId!==m.id&&!saving)reorder(dragId,m.id,false);setDragId('');}}>
      <div className="pin-pic" style={{aspectRatio:m.width&&m.height?`${Math.max(.45,Math.min(2.2,m.width/m.height))}`:'4/3'}}>
        {m.thumb?<img key={m.thumb} src={m.thumb} loading="lazy" alt="" draggable={false} onError={e=>{e.currentTarget.style.visibility='hidden';}}/>:<div className="ph"><Play size={28}/><span>{m.media}</span></div>}
        <button className="tile-activate" onClick={()=>setViewer(i)} aria-label={'Open '+prettyName(m.name)}/>
        <span className="t-marks">{m.pinned&&<span className="t-mark"><Pin size={12}/> Pinned</span>}{m.media==='video'&&<span className="t-mark"><Play size={12} fill="currentColor"/></span>}{board?.owned&&m.source==='legacy'&&board.visibility!=='private'&&<span className="t-mark gold" title="From your boards. Only you see it here"><Lock size={12}/> Only you</span>}</span>
        {!organising&&(m.originBoard||(isFeed&&m.source==='legacy'))&&<button className="tile-save" disabled={saving} onClick={()=>void openPin(m)}>Save</button>}
        {(board?.owned||mode==='uploads'||(id&&m.canRemove))&&!organising&&<span className="tile-tools">
          <Popover.Root modal={false}><Popover.Trigger asChild><button className="tile-ic" aria-label={'Options for '+prettyName(m.name)}><MoreHorizontal size={18}/></button></Popover.Trigger><Popover.Portal><Popover.Content className="pop pin-menu" align="end" sideOffset={8} collisionPadding={12}>
            {!board?.owned&&m.canRemove&&id&&<button className="menu-item" disabled={saving} onClick={()=>void social({op:'remove_repin',id,fileId:m.id},'Removed')}><X size={19}/> Remove my save</button>}
            {id&&board?.owned&&<>
              <button className="menu-item" disabled={saving} onClick={()=>void action({op:'pin_item',id,fileId:m.id,pinned:!m.pinned},m.pinned?'Unpinned':'Pinned to the top')}><Pin size={19}/> {m.pinned?'Unpin':'Pin to the top'}</button>
              {m.media==='image'&&(!m.originBoard||m.originBoard===id)&&m.ownAsset!==false&&<button className="menu-item" disabled={saving} onClick={()=>void action({op:'cover',id,fileId:board.coverFileId===m.id?null:m.id},'Cover updated')}><Image size={19}/> {board.coverFileId===m.id?'Stop using as cover':'Use as cover'}</button>}
              <button className="menu-item danger" disabled={saving} onClick={()=>void action({op:'remove',id,fileId:m.id},'Taken off this board.')}><X size={19}/> Take off this board</button>
            </>}
            {!id&&mode==='uploads'&&<label className="pin-field">Add to a board<select className="sort" value="" disabled={saving} onChange={e=>{if(e.target.value)void action({op:'add',id:e.target.value,fileId:m.id},'Added to the board.');}}><option value="">Choose…</option>{mine.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
            {m.source==='personal'&&m.ownAsset!==false&&(board?.owned||mode==='uploads')&&<>
              <label className="pin-field">Who can see it<select className="sort" value={m.audience||'private'} disabled={saving} onChange={e=>void action({op:'asset_audience',fileId:m.id,audience:e.target.value},'Updated')}>{Object.entries(visibilityLabels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
              <MediaMetadata item={m} onSave={()=>void reload(false,0,true)}/>
            </>}
          </Popover.Content></Popover.Portal></Popover.Root>
        </span>}
        {canOrganise&&!m.pinned&&<span className="pin-move"><button className="tile-ic" aria-label="Move earlier" disabled={saving||movable[0]?.id===m.id} onClick={()=>{const at=movable.findIndex(x=>x.id===m.id);if(at>0)reorder(m.id,movable[at-1].id,false);}}><ChevronLeft size={18}/></button><button className="tile-ic" aria-label="Move later" disabled={saving||movable.at(-1)?.id===m.id} onClick={()=>{const at=movable.findIndex(x=>x.id===m.id);if(at>=0&&at<movable.length-1)reorder(m.id,movable[at+1].id,true);}}><ChevronRight size={18}/></button></span>}
      </div>
      {(m.caption||m.creator||!!m.tags?.length)&&<div className="pin-text">
        {m.caption&&<p>{m.caption}</p>}
        {m.creator&&!(board?.owned&&m.ownAsset!==false)&&<a href={'/gallery/boards?mode=profile&user='+encodeURIComponent(m.creator)}>{m.creator}</a>}
        {!!m.tags?.length&&<div className="media-tags">{m.tags.slice(0,4).map(t=><a key={t} href={'/gallery/boards?mode='+(m.ownAsset!==false&&m.source==='personal'&&!m.originBoard?'uploads':'discover')+'&tag='+encodeURIComponent(t)}>#{t}</a>)}</div>}
      </div>}
    </article>)}{!items.length&&!upload&&<div className="gallery-empty"><Image size={32}/><h2>{id?'An empty board':'Nothing matches'}</h2><p>{id&&board?.owned?'Open the gallery and press Save on anything you like, or add your own pictures.':id?'Nothing has been added yet.':mode==='following'?'Follow a member or a board and their new pictures land here.':'Try fewer filters.'}</p>{id&&board?.owned&&<a className="btn btn-primary" href="/gallery">Find pictures</a>}</div>}</div>}
    {data?.nextSkip!=null&&<button className="btn board-load" disabled={busy} onClick={()=>void reload(true,data.nextSkip!)}>{busy?'Loading…':'Show more'}</button>}
    {board?.visibility==='community'&&<Discussion key={board.id} id={board.id}/>}

    {pin&&<div className="gm" onClick={()=>setPin(null)}><section className="gm-sheet" role="dialog" aria-modal="true" aria-label="Save to a board" onClick={e=>e.stopPropagation()}>
      <div className="save-head">{pin.thumb&&<img src={pin.thumb} alt=""/>}<h3>Save “{prettyName(pin.name)}”</h3></div>
      <div className="sb-list">{targets.filter(b=>b.id!==pin.originBoard&&(pin.source!=='legacy'||b.owned)).map(b=><button key={b.id} type="button" className="sb-row" disabled={saving} onClick={()=>void savePin(pin,b.id)}><span className="sb-pic"><Folder size={20}/></span><span className="sb-name">{b.name}<small><VisibilityIcon value={b.visibility}/> {b.owned?visibilityLabels[b.visibility]:'You can add to this'}</small></span><span className="sb-go">Save</span></button>)}</div>
      {!targets.length&&<p className="muted">You don’t have a board yet. Make one first.</p>}
      <div className="gm-acts"><button className="btn" onClick={()=>setPin(null)}>Cancel</button>{!targets.length&&<button className="btn btn-primary" onClick={()=>{setPin(null);setForm('new');}}>New board</button>}</div>
    </section></div>}
    {form&&<div className="gm" onClick={()=>setForm(null)}><BoardForm board={form==='edit'?board:undefined} onCancel={()=>setForm(null)} onDone={b=>{setForm(null);if(b)location.href='/gallery/boards?id='+b.id;else void reload();}}/></div>}
    {viewer!==null&&items[viewer]&&<Viewer items={items} index={viewer} boardId={id} onChange={setViewer} onClose={()=>setViewer(null)}/>}
    {notice&&<div className="toast" role="status">{notice}</div>}
    <Tour name="boards" steps={boardsTour} ready={!!data&&!busy&&quiet('mine')}/>
  </main>
  </div>;
}
export default function Page(){return <Suspense fallback={null}><Workspace/></Suspense>;}
