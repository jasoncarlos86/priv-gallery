'use client';
import { useEffect,useState } from 'react';
import Link from 'next/link';
import { FolderPlus,Globe,Upload,Folder,Users,Lock } from 'lucide-react';
import { boardPost,request,type BoardInfo } from './boards/client';
export default function BoardRail({folder}:{folder:string|null}){
  const [boards,setBoards]=useState<BoardInfo[]>([]),[err,setErr]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{const load=()=>request<{boards:BoardInfo[]}>('/api/boards?mode=mine&compact=1').then(d=>setBoards(d.boards)).catch(()=>{});void load();window.addEventListener('gallery:boards',load);return()=>window.removeEventListener('gallery:boards',load);},[]);
  const importFolder=async()=>{setBusy(true);setErr('');try{const d=await boardPost<{board:BoardInfo}>({op:'import_folder',folder});location.href='/gallery/boards?id='+d.board.id;}catch(e){setErr((e as Error).message);}finally{setBusy(false);}};
  return <nav className="board-rail-nav" aria-label="Personal boards">
    <span className="row-label">Boards</span>
    <Link href="/gallery/boards?mode=foryou" className="chip"><Globe size={15}/> For you + community</Link>
    <Link href="/gallery/boards?mode=community" className="chip"><Globe size={15}/> Community</Link>
    <span className="row-label">My library</span>
    <Link href="/gallery/boards" className="chip"><FolderPlus size={15}/> My boards</Link>
    <Link href="/gallery/boards?mode=uploads" className="chip"><Upload size={15}/> My uploads</Link>
    <Link href="/gallery/boards?mode=shared" className="chip"><Users size={15}/> Shared with me</Link>
    {boards.slice(0,8).map(b=><Link key={b.id} href={'/gallery/boards?id='+b.id} className="chip">{b.visibility==='private'?<Lock size={13}/>:<Folder size={13}/>}<span>{b.name}</span></Link>)}
    {folder&&<button className="chip" disabled={busy} onClick={()=>void importFolder()}><FolderPlus size={14}/>{busy?'Importing…':'Make board from this folder'}</button>}
    {err&&<small role="alert">{err}</small>}
  </nav>;
}
