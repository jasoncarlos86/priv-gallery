'use client';
import {useState} from 'react';
import {request} from './client';
export type Profile={username:string;displayName:string;bio:string;following:boolean;self:boolean};
export default function ProfileEditor({profile,onDone}:{profile:Profile;onDone:()=>void}){
 const [name,setName]=useState(profile.displayName),[bio,setBio]=useState(profile.bio),[busy,setBusy]=useState(false),[err,setErr]=useState('');
 return <form className="profile-editor" onSubmit={async e=>{e.preventDefault();setBusy(true);setErr('');try{await request('/api/boards/social',{op:'update_profile',displayName:name,bio});onDone();}catch(e){setErr((e as Error).message);}finally{setBusy(false);}}}>
 <label>Display name<input maxLength={60} value={name} onChange={e=>setName(e.target.value)}/></label><label>About<textarea maxLength={300} value={bio} onChange={e=>setBio(e.target.value)}/></label><p>Visible to eligible members only when you have a published community board. Never include personal contact details.</p>{err&&<p role="alert">{err}</p>}<button className="board-primary" disabled={busy}>{busy?'Saving…':'Save profile'}</button></form>;
}
