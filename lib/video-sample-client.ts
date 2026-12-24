/** Browser-only, advisory comparison of three normalized video timestamps.
 * No upload, sound playback or server video decoding. CORS/codec support required. */
type Frame={bits:bigint;rgb:number[]};
export function frameDistance(a:Frame,b:Frame){
 let bits=a.bits^b.bits,n=0;while(bits){bits&=bits-1n;n++;}
 return {bits:n,colour:Math.max(...a.rgb.map((x,i)=>Math.abs(x-b.rgb[i])))};
}
function waitFor(v:HTMLVideoElement,event:string,signal:AbortSignal){
 return new Promise<void>((resolve,reject)=>{
  const clean=()=>{v.removeEventListener(event,ok);v.removeEventListener('error',bad);signal.removeEventListener('abort',bad);};
  const ok=()=>{clean();resolve();},bad=()=>{clean();reject(new Error('Video could not be sampled (codec, CORS, or timeout)'));};
  if(signal.aborted)return bad();
  v.addEventListener(event,ok,{once:true});v.addEventListener('error',bad,{once:true});signal.addEventListener('abort',bad,{once:true});
 });
}
async function sample(src:string,signal:AbortSignal){
 const v=document.createElement('video');v.crossOrigin='anonymous';v.muted=true;v.playsInline=true;v.preload='metadata';
 try{
  const ready=waitFor(v,'loadedmetadata',signal);v.src=src;await ready;
  if(!Number.isFinite(v.duration)||v.duration<=0||!v.videoWidth||!v.videoHeight)throw new Error('Video metadata unavailable');
  const canvas=document.createElement('canvas');canvas.width=9;canvas.height=8;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx)throw new Error('Canvas unavailable');
  const frames:Frame[]=[];
  for(const fraction of [.1,.5,.9]){
   const seek=waitFor(v,'seeked',signal);v.currentTime=v.duration*fraction;await seek;
   if(v.readyState<2)await waitFor(v,'loadeddata',signal);
   ctx.drawImage(v,0,0,9,8);const d=ctx.getImageData(0,0,9,8).data;
   const lum=(i:number)=>d[i]*299+d[i+1]*587+d[i+2]*114;
   let bits=0n;const rgb=[0,0,0];
   for(let i=0;i<d.length;i+=4)for(let c=0;c<3;c++)rgb[c]+=d[i+c]/72;
   for(let y=0;y<8;y++)for(let x=0;x<8;x++){const i=(y*9+x)*4;bits=(bits<<1n)|BigInt(lum(i)>lum(i+4)?1:0);}
   frames.push({bits,rgb});
  }
  return {duration:v.duration,ratio:v.videoWidth/v.videoHeight,frames};
 }finally{v.removeAttribute('src');v.load();}
}
export async function compareVideoSamples(left:string,right:string){
 const c=new AbortController(),timer=setTimeout(()=>c.abort(),30000);
 try{
  const [a,b]=await Promise.all([sample(left,c.signal),sample(right,c.signal)]);
  const durationSimilar=Math.abs(a.duration-b.duration)<=Math.max(.5,Math.max(a.duration,b.duration)*.1);
  const aspectSimilar=Math.abs(Math.log(a.ratio/b.ratio))<=.15;
  const frames=a.frames.map((x,i)=>frameDistance(x,b.frames[i]));
  const matching=frames.filter(x=>x.bits<=6&&x.colour<=42).length;
  return {matching,total:frames.length,durationSimilar,aspectSimilar,advisoryMatch:matching===3&&durationSimilar&&aspectSimilar};
 }finally{clearTimeout(timer);c.abort();}
}
