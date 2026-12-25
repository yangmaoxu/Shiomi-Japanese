// Cloudflare Worker. Secrets: OWNER_UID and GH_TOKEN. Never put their values in this file.
const origin = 'https://yangmaoxu.github.io'
const repo = 'https://api.github.com/repos/yangmaoxu/Shiomi-Japanese-Private'
const projectKey = 'AIzaSyBxWHrQ0JO8lITzw7V_fWF16umywvVcebc'
const fileName = /^\d{13}-[a-f0-9]{32}$/
const headers = {
  'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers':'Authorization, Content-Type',
  'Access-Control-Allow-Methods':'POST, OPTIONS', 'Cache-Control':'no-store', 'Vary':'Origin'
}
const reply = (body,status=200) => Response.json(body,{headers,status})
function encode(text) {
  const bytes = new TextEncoder().encode(text)
  let raw=''
  for(let i=0;i<bytes.length;i+=8192) raw+=String.fromCharCode(...bytes.subarray(i,i+8192))
  return btoa(raw)
}
async function handle(req,env) {
  const path=new URL(req.url).pathname
  if(req.headers.get('Origin')!==origin) return reply({error:'origin'},403)
  if(!['/submit','/history','/review'].includes(path)) return reply({error:'route'},404)
  if(req.method==='OPTIONS') return new Response(null,{status:204,headers})
  if(req.method!=='POST') return reply({error:'method'},405)
  if(!env.OWNER_UID||!env.GH_TOKEN) return reply({error:'setup'},503)
  const token=req.headers.get('Authorization')?.match(/^Bearer ([\w.-]+)$/)?.[1]
  if(!token) return reply({error:'login'},401)
  const auth=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key='+projectKey,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({idToken:token}),redirect:'error'
  })
  if(!auth.ok) return reply({error:auth.status===400?'login':'firebase'},auth.status===400?401:502)
  const user=(await auth.json()).users?.[0]
  if(!user||user.disabled||user.localId!==env.OWNER_UID.trim()) return reply({error:'owner'},403)
  if(Number(req.headers.get('content-length'))>700000) return reply({error:'size'},413)
  const raw=await req.text()
  if(new TextEncoder().encode(raw).length>700000) return reply({error:'size'},413)
  let data
  try{data=JSON.parse(raw)}catch{return reply({error:'format'},400)}
  const w=data?.id,s=data?.submissionId
  if(typeof w!=='string'||!/^W\d{2,5}$/.test(w)||
    (path!=='/history'&&(typeof s!=='string'||!fileName.test(s)))) return reply({error:'format'},400)
  const gh=(route,opts={})=>fetch(repo+route,{redirect:'error',...opts,headers:{
    'Authorization':'Bearer '+env.GH_TOKEN.trim(),'User-Agent':'Shiomi-Workbook',
    'Accept':'application/vnd.github+json','Content-Type':'application/json'
  }})
  const meta=await gh('')
  if(!meta.ok||(await meta.json()).private!==true) return reply({error:'repository'},503)
  if(path==='/submit'){
    if(data.type!=='submission'||data.week?.id!==w||!Array.isArray(data.answers)||!data.answers.length)
      return reply({error:'format'},400)
    const body=JSON.stringify({message:'Submit '+w+' / '+s,content:encode(raw)})
    const r=await gh('/contents/submissions/'+w+'/'+s+'.json',{method:'PUT',body})
    if(r.status===201)return reply({submissionId:s},201)
    return reply({error:[409,422].includes(r.status)?'duplicate':'write'},409)
  }
  if(path==='/history'){
    async function names(folder){
      const r=await gh('/contents/'+folder+'/'+w)
      if(r.status===404)return []
      if(!r.ok)throw Error()
      return (await r.json()).filter(x=>x.type==='file'&&x.name.endsWith('.json')).map(x=>x.name.slice(0,-5)).filter(x=>fileName.test(x))
    }
    const [subs,graded]=await Promise.all([names('submissions'),names('reviews')])
    return reply({list:subs.sort().reverse().map(id=>({id,graded:graded.includes(id)}))})
  }
  const r=await gh('/contents/reviews/'+w+'/'+s+'.json')
  if(!r.ok)return reply({error:r.status===404?'pending':'read'},r.status===404?404:502)
  const file=await r.json()
  if(file.type!=='file'||file.encoding!=='base64')throw Error()
  const result=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(file.content),c=>c.charCodeAt(0))))
  if(result.id!==w||result.submissionId!==s||result.type!=='review')return reply({error:'format'},422)
  return reply(result)
}
export default {async fetch(req,env){try{return await handle(req,env)}catch{return reply({error:'network'},502)}}}
