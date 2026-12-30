// Single public read-only staging backend. Domain routes import only public interfaces.
// Privileged execution operations are NOT exposed by this entrypoint.
import { proof } from './modules/proof/public.ts';

const headers = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
};
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers});
const handlers=new Map<string,(r:Request)=>Promise<Response>>([
  ['proof',proof],
]);
Deno.serve(async (req:Request)=>{
  if(req.method!=='GET')return json({error:'READ_ONLY'},405);
  const url=new URL(req.url);
  const path=url.pathname.replace(/^\/functions\/v1\/portfolio-v3(?=\/|$)/,'')
    .replace(/^\/portfolio-v3(?=\/|$)/,'').replace(/^\/|\/$/g,'');
  if(!path&&!url.search)return json({status:'READY',architecture:'MODULAR_READ_ONLY_STAGING',
    activeModules:[...handlers.keys()],scope:'Curated public/synthetic evidence only'});
  const handler=handlers.get(path);
  if(!handler)return json({error:'NOT_FOUND'},404);
  try{return await handler(req)}
  catch{return json({error:'MODULE_UNAVAILABLE',status:'WITHHELD'},503)}
});
