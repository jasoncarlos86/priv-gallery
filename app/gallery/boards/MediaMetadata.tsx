'use client';
import {useState} from 'react';
import {suggestTags} from '../../../lib/media-organise';
import {request,type MediaItem} from './client';
export default function MediaMetadata({item,onSave}:{item:MediaItem;onSave:()=>void}){
 const [tags,setTags]=useState((item.tags||[]).join(', ')),[caption,setCaption]=useState(item.caption||''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const suggested=suggestTags(item.name,item.media,item.width,item.height);
 return <form className="media-metadata" onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{await request('/api/boards/metadata',{fileId:item.id,tags:tags.split(',').map(x=>x.trim()).filter(Boolean),caption});onSave();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>
 <label>Caption<textarea maxLength={1000} value={caption} onChange={e=>setCaption(e.target.value)}/></label>
 <label>Tags (comma separated)<input value={tags} maxLength={850} onChange={e=>setTags(e.target.value)}/></label>
 <div className="tag-suggestions">{suggested.map(t=><button type="button" key={t} disabled={busy||tags.split(',').some(x=>x.trim()===t)} onClick={()=>setTags(x=>[x.trim(),t].filter(Boolean).join(', '))}>+ {t}</button>)}</div>
 <small>Suggestions use filename, media type and orientation. Captions and tags follow the media’s visibility.</small>
 {error&&<p role="alert">{error}</p>}<button className="board-primary" disabled={busy}>{busy?'Saving…':'Save details'}</button>
 </form>;
}
