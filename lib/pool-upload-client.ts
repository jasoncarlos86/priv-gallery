import { canTryAnotherNode } from './pool-upload-policy';
type Uploaded = {fileId:string;filePath:string;name?:string};
type Grant = {existing?:boolean;slot:number;url:string;fields:Record<string,string>;ticket:string};
const call = async (body:unknown) => {
  const r = await fetch('/api/admin/pool',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data = await r.json().catch(()=>({}));
  if (!r.ok) throw Object.assign(new Error(data.error || 'Pool request failed'),{status:r.status});
  return data;
};
function transfer(blob:Blob,name:string,grant:Grant,progress:(p:number)=>void):Promise<string> {
  return new Promise((resolve,reject)=>{
    const fd = new FormData();
    fd.append('file',blob,name);
    for (const [key,value] of Object.entries(grant.fields)) fd.append(key,value);
    const xhr = new XMLHttpRequest();
    xhr.open('POST',grant.url); xhr.timeout=120_000;
    xhr.upload.onprogress = e=>{if(e.lengthComputable)progress(e.loaded/e.total);};
    xhr.onload=()=>{
      let data: {fileId?:string;message?:string} = {};
      try {data=JSON.parse(xhr.responseText);} catch {}
      if(xhr.status>=200 && xhr.status<300 && data.fileId) return resolve(data.fileId);
      reject(Object.assign(new Error(data.message || 'Unconfirmed upload response ('+xhr.status+')'),{status:xhr.status}));
    };
    xhr.onerror=xhr.ontimeout=()=>reject(new Error('Upload outcome unknown; check provider before retrying'));
    xhr.send(fd);
  });
}
export async function poolMode():Promise<boolean>{
  const r=await fetch('/api/admin/pool',{cache:'no-store'});
  if(!r.ok)throw new Error('Could not check storage pool configuration');
  return (await r.json()).enabled === true;
}
export async function uploadToPool(blob:Blob,name:string,folder:string,kind:'media'|'poster',progress=(p:number)=>{}):Promise<Uploaded>{
  const excluded:number[]=[];
  for(let n=0;n<50;n++){
    const grant:Grant=await call({op:'prepare',name,folder,kind,mime:blob.type || 'application/octet-stream',bytes:blob.size,excluded});
    if(grant.existing && kind==='poster') return {fileId:'',filePath:folder+'/'+name,name};
    let fileId:string;
    try{fileId=await transfer(blob,name,grant,progress);}
    catch(e){
      const error=e as Error & {status?:number};
      if(!canTryAnotherNode(error.status || 0,error.message))throw error;
      excluded.push(grant.slot); continue;
    }
    // Completion retries are safe; never send the binary again after an accepted upload.
    try{return await call({op:'complete',ticket:grant.ticket,fileId});}
    catch(e){
      // Retain the signed completion ticket locally for a manual recovery, not in logs or other services.
      try{localStorage.setItem('priv-gallery-pool-pending:'+fileId,JSON.stringify({ticket:grant.ticket,fileId}));}catch{}
      throw new Error((e as Error).message + ' Completion retained in this browser.');
    }
  }
  throw new Error('No eligible storage account remains');
}
