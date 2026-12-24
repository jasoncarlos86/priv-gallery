import {NextResponse,type NextRequest} from 'next/server';
import {timingSafeEqual} from 'node:crypto';
import {ensureBoardTables} from '@/lib/boards';
import {ikClient} from '@/lib/imagekit';
import {runBoardIndex} from '@/lib/board-index';
export const runtime='nodejs',dynamic='force-dynamic',maxDuration=60;
export async function GET(req:NextRequest){
 const secret=process.env.CRON_SECRET;
 const actual=Buffer.from(req.headers.get('authorization')||''),expected=Buffer.from('Bearer '+(secret||''));
 if(!secret||actual.length!==expected.length||!timingSafeEqual(actual,expected))return NextResponse.json({error:'Unauthorized'},{status:401});
 // Explicit opt-in: no additional scheduled jobs or provider costs by default.
 if(process.env.BOARD_INDEX_CRON!=='true')return NextResponse.json({enabled:false});
 try{
  const ik=ikClient();if(!ik)return NextResponse.json({error:'Storage unavailable'},{status:503});
  await ensureBoardTables();
  const [images,videos]=await Promise.all([runBoardIndex(ik,'image',null,3),runBoardIndex(ik,'video',null,3)]);
  return NextResponse.json({enabled:true,images,videos},{headers:{'Cache-Control':'no-store'}});
 }catch{return NextResponse.json({error:'Index batch failed'},{status:500});}
}
