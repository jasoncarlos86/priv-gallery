'use client';
import { useRef,useState } from 'react';
import { UploadCloud,CheckCircle2 } from 'lucide-react';
import { request,fmtBytes,type BoardInfo,type Usage } from './client';
type Entry={id:string;file:File;progress:number;status:'queued'|'uploading'|'registering'|'done'|'error';error?:string;reservation?:string;fileId?:string};
function send(file:File,auth:{url:string;fields:Record<string,string>},progress:(n:number)=>void):Promise<string>{
  return new Promise((resolve,reject)=>{
    const xhr=new XMLHttpRequest(),form=new FormData();for(const [k,v] of Object.entries(auth.fields))form.append(k,v);form.append('file',file);
    xhr.open('POST',auth.url);xhr.timeout=180000;
    xhr.upload.onprogress=e=>{if(e.lengthComputable)progress(Math.round(e.loaded/e.total*100));};
    xhr.onload=()=>{let d;try{d=JSON.parse(xhr.responseText);}catch{reject(new Error('Upload response unavailable'));return;}if(xhr.status>=200&&xhr.status<300&&d.fileId)resolve(d.fileId);else reject(new Error(d.message||'ImageKit rejected upload'));};
    xhr.onerror=()=>reject(new Error('Connection interrupted'));xhr.ontimeout=()=>reject(new Error('Upload timed out'));xhr.send(form);
  });
}
export default function BoardUpload({boards,usage,initial,onDone}:{boards:BoardInfo[];usage:Usage;initial?:string;onDone:()=>void}){
  const [entries,setEntries]=useState<Entry[]>([]),[board,setBoard]=useState(initial||''),[running,setRunning]=useState(false),[drag,setDrag]=useState(false);
  const input=useRef<HTMLInputElement>(null);
  const patch=(id:string,v:Partial<Entry>)=>setEntries(old=>old.map(x=>x.id===id?{...x,...v}:x));
  function select(files:FileList|File[]){
    const list=Array.from(files).map(f=>({id:crypto.randomUUID(),file:f,progress:0,status:'queued' as const}));
    setEntries(prev=>[...prev,...list].slice(0,30));
  }
  async function start(){
    if(running)return;setRunning(true);
    for(const e of entries.filter(x=>x.status==='queued'||(x.status==='error'&&x.fileId&&x.reservation))){
      try{
        let reservation=e.reservation,fileId=e.fileId;
        if(e.file.size>100*1024**2)throw new Error('File exceeds the upload limit');
        if(!reservation||!fileId){
          patch(e.id,{status:'uploading',error:undefined});
          const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await e.file.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');
          const payload={op:'prepare',name:e.file.name,mime:e.file.type,size:e.file.size,boardId:board,sha256};
          type Auth={id:string;url:string;fields:Record<string,string>;duplicate?:boolean;name?:string;fileId?:string};
          let auth=await request<Auth>('/api/boards/upload',payload);
          if(auth.duplicate){
            if(!window.confirm('Possible duplicate: '+auth.name+'. Upload another copy anyway?')){
              patch(e.id,{status:'done',progress:100,error:'Skipped possible duplicate'});continue;
            }
            auth=await request<Auth>('/api/boards/upload',{...payload,allowDuplicate:true});
          }
          reservation=auth.id;patch(e.id,{reservation});
          fileId=await send(e.file,auth,n=>patch(e.id,{progress:n}));patch(e.id,{fileId,status:'registering'});
        }
        await request('/api/boards/upload',{op:'complete',id:reservation,fileId});
        patch(e.id,{status:'done',progress:100,error:undefined});
      }catch(err){patch(e.id,{status:'error',error:(err as Error).message});}
    }
    setRunning(false);onDone();
  }
  return <section className="board-upload-card">
    <div className="board-upload-top"><div><h2>Upload media</h2><p>Uploads start private. Choose a board or add them to your library.</p></div><span>{fmtBytes(usage.used)} / {fmtBytes(usage.quota)} reserved</span></div>
    <select aria-label="Upload destination" value={board} onChange={e=>setBoard(e.target.value)} disabled={running}><option value="">My uploads only</option>{boards.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select>
    {!usage.enabled?<p role="status">Uploads are disabled by your administrator.</p>:<>
      <input ref={input} type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime" hidden onChange={e=>{if(e.target.files)select(e.target.files);e.target.value='';}}/>
      <button className={`board-drop${drag?' dragging':''}`} disabled={running} onClick={()=>input.current?.click()} onDragOver={e=>{e.preventDefault();if(!running)setDrag(true);}} onDragLeave={()=>setDrag(false)} onDrop={e=>{e.preventDefault();setDrag(false);if(!running)select(e.dataTransfer.files);}}>
        <UploadCloud size={28}/><strong>Choose images or videos</strong><span>or drop files here · images up to 25 MiB, videos up to 100 MiB</span>
      </button>
      <div className="board-upload-queue">{entries.map(e=><div key={e.id} className="board-upload-row"><span><strong>{e.file.name}</strong><small>{e.error||e.status} · {fmtBytes(e.file.size)}</small>{e.status==='uploading'&&<progress max={100} value={e.progress}/>}</span>{e.status==='done'?<CheckCircle2 size={18}/>:<button disabled={running} onClick={()=>setEntries(p=>p.filter(x=>x.id!==e.id))}>Remove</button>}</div>)}</div>
      <button className="board-primary" disabled={running||!entries.some(e=>e.status==='queued'||(e.status==='error'&&e.fileId&&e.reservation))} onClick={()=>void start()}>{running?'Uploading…':'Upload selected / retry registration'}</button>
      <small>Possible duplicates are flagged using a client checksum or matching name and size. No media is automatically deleted. Failed or unconfirmed upload reservations count towards your quota until reviewed. Failed registrations can be retried here without uploading again.</small>
    </>}
  </section>;
}
