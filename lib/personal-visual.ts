import sharp from 'sharp';
import {bitsDiff,split} from './fingerprint';

/** Image-only, versioned 64-bit dHash plus mean RGB. Not proof of byte identity. */
export async function visualHash(input:Buffer){
  const pixels=await sharp(input,{limitInputPixels:4_000_000}).rotate().flatten({background:'#fff'})
    .resize(9,8,{fit:'fill'}).toColourspace('srgb').removeAlpha().raw().toBuffer();
  if(pixels.length!==9*8*3)throw new Error('Unexpected thumbnail channels');
  const lum=(i:number)=>pixels[i]*299+pixels[i+1]*587+pixels[i+2]*114;
  let bits=0n;const sum=[0,0,0];
  for(let i=0;i<pixels.length;i++)sum[i%3]+=pixels[i];
  for(let y=0;y<8;y++)for(let x=0;x<8;x++){
    const i=(y*9+x)*3;bits=(bits<<1n)|BigInt(lum(i)>lum(i+3)?1:0);
  }
  return 'v1:'+bits.toString(16).padStart(16,'0')+sum.map(n=>Math.round(n/72).toString(16).padStart(2,'0')).join('');
}
export type Visual={visual_hash:string|null;width:number|null;height:number|null};
export function visualDistance(a:Visual,b:Visual):number|null{
  if(!a.visual_hash||!b.visual_hash||!/^v1:[a-f0-9]{22}$/.test(a.visual_hash)||!/^v1:[a-f0-9]{22}$/.test(b.visual_hash))return null;
  if(a.width&&a.height&&b.width&&b.height&&Math.abs(Math.log((a.width/a.height)/(b.width/b.height)))>.15)return null;
  const x=a.visual_hash.slice(3),y=b.visual_hash.slice(3);
  for(let i=16;i<22;i+=2)if(Math.abs(parseInt(x.slice(i,i+2),16)-parseInt(y.slice(i,i+2),16))>42)return null;
  const diff=bitsDiff(split(x),split(y));
  return diff<=6?diff:null;
}
/** Only call on a server-generated signed thumbnail URL; cap bytes and request time. */
export async function hashThumbnail(url:string){
  const res=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(9000),redirect:'error'});
  if(!res.ok||!res.body)throw new Error('Thumbnail unavailable');
  const reader=res.body.getReader(),chunks:Buffer[]=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>2*1024*1024)throw new Error('Thumbnail too large');chunks.push(Buffer.from(value));}}
  finally{await reader.cancel().catch(()=>{});}
  return visualHash(Buffer.concat(chunks));
}
