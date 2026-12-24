'use client';
import { useEffect,useState } from 'react';
import { boardPost,request,type BoardInfo } from './client';

/** Saving a legacy image creates a reference only and never extends the original ACL. */
export default function BoardSave({fileId}:{fileId:string}){
  const [boards,setBoards]=useState<BoardInfo[]>([]),[id,setId]=useState(''),[name,setName]=useState(''),[busy,setBusy]=useState(false),[status,setStatus]=useState('');
  useEffect(()=>{const c=new AbortController();request<{boards:BoardInfo[]}>('/api/boards?mode=mine&compact=1',undefined,c.signal).then(d=>setBoards(d.boards)).catch(()=>{});return()=>c.abort();},[]);
  async function save(){
    setBusy(true);setStatus('');
    try{
      let target=id;
      if(target==='new'){const d=await boardPost<{board:BoardInfo}>({op:'create',name,visibility:'private'});target=d.board.id;setBoards(x=>[d.board,...x]);setId(target);setName('');}
      await boardPost({op:'add',id:target,fileId});setStatus('Saved to board. Existing media permissions remain unchanged.');
      window.dispatchEvent(new Event('gallery:boards'));
    }catch(e){setStatus((e as Error).message);}finally{setBusy(false);}
  }
  return <div className="field" style={{borderTop:'1px solid #39414d',paddingTop:12,marginTop:14}}>
    <label htmlFor="board-save-select">Save to a board</label>
    <select id="board-save-select" className="sort" value={id} onChange={e=>setId(e.target.value)}><option value="">Choose a board</option>{boards.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}<option value="new">+ Create private board</option></select>
    {id==='new'&&<input value={name} onChange={e=>setName(e.target.value.slice(0,100))} placeholder="Board name" aria-label="New board name"/>}
    <button className="btn btn-primary" disabled={busy||!id||(id==='new'&&!name.trim())} onClick={()=>void save()}> {busy?'Saving…':'Save to board'}</button>
    {status&&<p role="status" className="muted">{status}</p>}
  </div>;
}
