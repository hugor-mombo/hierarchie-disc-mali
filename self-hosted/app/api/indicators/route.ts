import {requireUser,apiError} from '../../../lib/auth.mjs';
import {assertOrigin} from '../../../lib/security.mjs';
import {readIndicators,saveIndicator,setIndicatorActive,importIndicators,refreshIndicatorMetadata} from '../../../lib/indicator-store.mjs';
import {indicatorCSV} from '../../../lib/indicator-mappings.mjs';
export const dynamic='force-dynamic';export const runtime='nodejs';
const noStore={'Cache-Control':'no-store'};
export async function GET(request:Request){try{
 await requireUser(request);
 const params=new URL(request.url).searchParams,workflow=params.get('workflow')||'asc';
 const data=await readIndicators(workflow);
 if(params.get('format')==='csv')return new Response(indicatorCSV(data.rows,data.metadata),{headers:{...noStore,'Content-Type':'text/csv; charset=utf-8','Content-Disposition':`attachment; filename="indicateurs-dhis2-${workflow}.csv"`}});
 return Response.json(data,{headers:noStore});
}catch(e){return apiError(e);}}
export async function POST(request:Request){try{
 assertOrigin(request);const u=await requireUser(request,'edit'),b=await request.json(),workflow=b.workflow;
 let importResult=null;
 if(b.action==='save')await saveIndicator(workflow,b.row||{},u.id);
 else if(b.action==='active')await setIndicatorActive(workflow,Number(b.id),b.active,u.id);
 else if(b.action==='import')importResult=await importIndicators(workflow,b.csv,b.apply===true,u.id);
 else if(b.action==='metadata')await refreshIndicatorMetadata(process.env,u.id,b.addDataset||undefined);
 else throw Error('Action inconnue.');
 return Response.json({...await readIndicators(workflow),importResult},{headers:noStore});
}catch(e){return apiError(e);}}
