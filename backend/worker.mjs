const ORIGIN = "https://utcassyxz.github.io";
const ALLOWED_ORIGINS = new Set([ORIGIN,"https://cisheng.sunyangxuezhe.workers.dev"]);
const CATEGORIES = new Set(["地理","诗人","时代","自然","抽象","时序","物件","人物","哲人","典籍","文化","辞采"]);
const header = {"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"};
const cors = {"Access-Control-Allow-Origin":ORIGIN,"Vary":"Origin","Access-Control-Allow-Methods":"GET, POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type"};
const json = (data,status=200,extra={}) => new Response(JSON.stringify(data),{status,headers:{...header,...extra}});
const clean = (x,n) => typeof x==="string"?x.trim().normalize("NFKC").slice(0,n):"";
const day = () => new Date().toISOString().slice(0,10);
const hash = async value => [...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)))].map(x=>x.toString(16).padStart(2,"0")).join("");
async function authorized(req,env){
  if(!env.ADMIN_TOKEN || env.ADMIN_TOKEN.length<24)return false;
  const value=req.headers.get("Authorization")||"";
  if(!value.startsWith("Bearer ")||value.length>512)return false;
  const [a,b]=await Promise.all([hash(value.slice(7)),hash(env.ADMIN_TOKEN)]);
  let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);
  return d===0;
}
async function body(req,limit=18000){
  const n=Number(req.headers.get("Content-Length")||0);
  if(n>limit)throw new Error("too_large");
  const reader=req.body?.getReader();if(!reader)throw new Error("invalid");
  const chunks=[];let bytes=0;
  while(true){const p=await reader.read();if(p.done)break;bytes+=p.value.length;if(bytes>limit){await reader.cancel();throw new Error("too_large")}chunks.push(p.value)}
  let full=new Uint8Array(bytes),idx=0;for(const c of chunks){full.set(c,idx);idx+=c.length}
  return JSON.parse(new TextDecoder().decode(full));
}
const bad = message => json({error:message},400,cors);
function validate(v){
  if(!v||v.honeypot||v.permission!==true)return null;
  const name=clean(v.name,40),category=clean(v.category,12),source=clean(v.source,500);
  if(!name||!CATEGORIES.has(category)||!Array.isArray(v.groups)||v.groups.length<4||v.groups.length>6)return null;
  const groups=Array.from({length:6},(_,i)=>{
    const a=v.groups[i]??[];
    if(!Array.isArray(a))throw new Error("invalid");
    return [...new Set(a.map(x=>clean(x,100)).filter(Boolean))].slice(0,35)
  });
  if(groups.flat().length<3||groups.flat().length>120)return null;
  const aliases=Array.isArray(v.aliases)?[...new Set(v.aliases.map(x=>clean(x,40)).filter(Boolean))].slice(0,8):[];
  return {name,category,aliases,groups,source};
}
function deviceInfo(ua){
  if(/bot|spider|crawl|headless|preview/i.test(ua))return null;
  const device=/iPad|Tablet/i.test(ua)||(/Android/i.test(ua)&&!/Mobile/i.test(ua))?"平板":/Mobile|iPhone|Android/i.test(ua)?"手机":"电脑/其他";
  const browser=/EdgA?\//.test(ua)?"Edge":/OPR\//.test(ua)?"Opera":/Firefox|FxiOS/i.test(ua)?"Firefox":/Chrome|CriOS/i.test(ua)?"Chrome":/Safari/i.test(ua)?"Safari":"其他";
  const os=/Android/i.test(ua)?"Android":/iPhone|iPad|iPod/i.test(ua)?"iOS":/Windows/i.test(ua)?"Windows":/Macintosh|Mac OS/i.test(ua)?"macOS":/Linux/i.test(ua)?"Linux":"其他";
  return {device,browser,os};
}
function referrerHost(s){
  if(!s)return "直接/未知";
  try{const u=new URL(s.includes("://")?s:"https://"+s);return /^[a-z0-9.-]{1,160}$/i.test(u.hostname)?u.hostname.toLowerCase():"其他"}catch{return "其他"}
}
async function approved(req,env,ctx){
  const cursor=clean(new URL(req.url).searchParams.get("after"),40);
  const key=new Request(new URL(req.url).origin+"/api/approved?after="+encodeURIComponent(cursor));
  const cache=typeof caches!=="undefined"?caches.default:null;
  if(cache){const old=await cache.match(key);if(old)return old}
  const rows=(await env.DB.prepare("SELECT id,name,category,aliases,groups_json FROM submissions WHERE status = 'approved' AND id > ? ORDER BY id LIMIT 200").bind(cursor).all()).results;
  const entries=rows.map(r=>({name:r.name,category:r.category,aliases:JSON.parse(r.aliases||"[]"),groups:JSON.parse(r.groups_json)}));
  const response=json({entries,next:rows.length===200?rows[rows.length-1].id:null},200,{...cors,"Cache-Control":"public, max-age=120"});
  if(cache)ctx.waitUntil(cache.put(key,response.clone()));
  return response;
}
async function submit(req,env){
  let v;try{v=validate(await body(req));}catch{return bad("投稿格式不正确")}
  if(!v)return bad("请填写至少三个联想词，选择类别，并同意投稿发布条款。");
  const payload=JSON.stringify(v),fingerprint=await hash(payload);
  const result=await env.DB.prepare(`INSERT OR IGNORE INTO submissions(id,name,category,aliases,groups_json,source_note,fingerprint)
    SELECT ?,?,?,?,?,?,? WHERE (SELECT count(*) FROM submissions WHERE submitted_at >= ?) < 1000`)
    .bind(crypto.randomUUID(),v.name,v.category,JSON.stringify(v.aliases),JSON.stringify(v.groups),v.source,fingerprint,day()+" 00:00:00").run();
  if(!result.meta.changes)return json({error:"今日已达投稿上限，或这份投稿已提交过。"},409,cors);
  return json({status:"pending",message:"投稿成功，等待审核。"},201,cors);
}
async function visit(req,env){
  let v;try{v=await body(req,1800)}catch{return bad("无效访问事件")}
  const info=deviceInfo(req.headers.get("User-Agent")||"");if(!info)return json({ok:true},200,cors);
  const country=/^[A-Z]{2}$/.test(req.cf?.country||"")?req.cf.country:"XX";
  const ref=referrerHost(clean(v?.referrer,180));
  await env.DB.prepare(`INSERT INTO daily_visits(day,country,device,browser,os,referrer,views,visits)
    VALUES(?,?,?,?,?,?,1,?) ON CONFLICT(day,country,device,browser,os,referrer)
    DO UPDATE SET views=views+1,visits=visits+excluded.visits`).bind(day(),country,info.device,info.browser,info.os,ref,v?.newVisit===true?1:0).run();
  return json({ok:true},200,cors);
}
async function overview(env){
  const from=new Date(Date.now()-29*86400000).toISOString().slice(0,10);
  const statements=[
    env.DB.prepare("SELECT day,sum(views) AS views,sum(visits) AS visits FROM daily_visits WHERE day>=? GROUP BY day ORDER BY day DESC").bind(from),
    ...["country","device","browser","os","referrer"].map(col=>env.DB.prepare(`SELECT ${col} AS label,sum(views) AS views,sum(visits) AS visits FROM daily_visits WHERE day>=? GROUP BY ${col} ORDER BY views DESC LIMIT 15`).bind(from)),
    env.DB.prepare("SELECT status,count(*) AS count FROM submissions GROUP BY status"),
    env.DB.prepare("SELECT id,name,category,aliases,groups_json,source_note,submitted_at FROM submissions WHERE status='pending' ORDER BY submitted_at DESC LIMIT 100")
  ];
  const r=await env.DB.batch(statements);
  return {daily:r[0].results,dimensions:Object.fromEntries(["country","device","browser","os","referrer"].map((c,i)=>[c,r[i+1].results])),counts:r[6].results,pending:r[7].results.map(x=>({...x,groups:JSON.parse(x.groups_json),aliases:JSON.parse(x.aliases||"[]"),groups_json:undefined}))};
}
async function review(req,env){
  const v=await body(req,1024);
  if(!/^[0-9a-f-]{36}$/.test(v.id)||!["approved","rejected"].includes(v.status))return json({error:"无效审核操作"},400);
  const r=await env.DB.prepare("UPDATE submissions SET status=?,reviewed_at=datetime('now') WHERE id=? AND status='pending'").bind(v.status,v.id).run();
  if(!r.meta.changes)return json({error:"此投稿已审核或不存在"},409);
  return json({ok:true,status:v.status});
}
const ADMIN_HTML = `<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>词生 · 管理书房</title>
<style>body{margin:0;background:#f4f1e9;color:#263e31;font:15px/1.6 system-ui,sans-serif}main{max-width:1050px;margin:auto;padding:28px}h1,h2,h3{font-family:Georgia,"Songti SC",serif}h1{font-size:35px}button,input{font:inherit;padding:10px 15px;border:1px solid #aebeb1;border-radius:4px}button{background:#284b43;color:white;cursor:pointer}input{background:white;min-width:230px}article,section.card{background:#fffdf5;border:1px solid #d7dccd;padding:18px;margin:12px 0;border-radius:4px;overflow:auto}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px}.metric{font-size:29px;font-weight:650}table{border-collapse:collapse;width:100%;font-size:13px}th,td{padding:8px;text-align:left;border-bottom:1px solid #e1e4d9}td:first-child{overflow-wrap:anywhere}.reject{background:#934f43}.muted{color:#657165}.tag{display:inline-block;margin:3px;background:#eaf0e6;padding:3px 7px}.actions{display:flex;gap:8px}#status{color:#934f43}a{color:#284b43}</style>
<main><h1>词生 · 管理书房</h1><p class="muted">仅站主使用。访客数据为匿名聚合量；投稿经审核后才公开。</p><form id="login"><label>管理密钥 <input id="secret" type="password" minlength="24" required autocomplete="off"></label> <button>进入后台</button></form><p id="status" role="status"></p><div id="dash" hidden><div class="actions"><button id="refresh">刷新</button><button id="logout">锁定后台</button><a href="https://utcassyxz.github.io/cisheng/">返回词生</a></div><h2>近 30 天访问概况（UTC）</h2><div id="summary" class="grid"></div><div id="metrics" class="grid"></div><h2 id="pendingTitle">待审投稿</h2><div id="pending"></div></div></main>
<script>
let token="";const $=id=>document.getElementById(id);const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n};
async function api(path,options={}){const r=await fetch(path,{...options,headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"}});const v=await r.json();if(!r.ok)throw Error(v.error||"请求失败");return v}
function table(rows,keys,labels){const t=el("table"),h=el("tr");labels.forEach(x=>h.append(el("th",x)));t.append(h);for(const row of rows){const tr=el("tr");keys.forEach(k=>tr.append(el("td",String(row[k]??""))));t.append(tr)}return t}
function card(root,title,content){const c=el("section");c.className="card";c.append(el("h3",title),content);root.append(c)}
async function load(){try{const v=await api("/admin/overview");$("status").textContent="";$("dash").hidden=false;$("login").hidden=true;$("summary").replaceChildren();$("metrics").replaceChildren();$("pending").replaceChildren();
let views=0,visits=0;v.daily.forEach(x=>{views+=x.views;visits+=x.visits});for(const [label,num] of [["页面浏览量",views],["匿名会话访问",visits],["待审稿件",v.counts.find(x=>x.status==="pending")?.count||0],["已批准",v.counts.find(x=>x.status==="approved")?.count||0]]){const p=el("div",String(num));p.className="metric";card($("summary"),label,p)}
card($("metrics"),"每日趋势",table(v.daily,["day","views","visits"],["日期","浏览","访问"]));for(const [key,label] of Object.entries({country:"国家/地区",device:"设备类别",browser:"浏览器",os:"操作系统",referrer:"来源域名"})){card($("metrics"),label,table(v.dimensions[key],["label","views","visits"],["维度","浏览","访问"]))}
if(!v.pending.length)$("pending").append(el("p","暂无待审投稿"));for(const s of v.pending){const a=el("article");a.append(el("h3",s.name+" · "+s.category),el("p","投稿日期："+s.submitted_at),el("p","别名："+s.aliases.join("、")));const names=["地理与场景","物象与名词","文史与典故","气质与神韵","列锦与意象组合","象征与联想跳跃"];s.groups.forEach((g,i)=>{if(!g.length)return;const line=el("p");line.append(el("strong",names[i]+"："));g.forEach(w=>{const span=el("span",w);span.className="tag";line.append(span)});a.append(line)});if(s.source_note)a.append(el("p","来源与创作说明："+s.source_note));let buttons=el("div");buttons.className="actions";for(const [status,label] of [["approved","批准公开"],["rejected","驳回"]]){const b=el("button",label);if(status==="rejected")b.className="reject";b.onclick=async()=>{if(!confirm(label+"「"+s.name+"」？"))return;b.disabled=true;try{await api("/admin/review",{method:"POST",body:JSON.stringify({id:s.id,status})});await load()}catch(e){$("status").textContent=e.message;b.disabled=false}};buttons.append(b)}a.append(buttons);$("pending").append(a)}
}catch(e){$("status").textContent=e.message}}
$("login").onsubmit=e=>{e.preventDefault();token=$("secret").value;$("secret").value="";load()};$("refresh").onclick=load;$("logout").onclick=()=>{token="";$("dash").hidden=true;$("login").hidden=false;$("pending").replaceChildren();$("metrics").replaceChildren();$("summary").replaceChildren();$("status").textContent=""};
</script></html>`;
export default {async fetch(req,env,ctx){
  const path=new URL(req.url).pathname,method=req.method;
  try{
    if(path==="/admin"&&method==="GET")return new Response(ADMIN_HTML,{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"}});
    if(path.startsWith("/admin/")){
      if(!await authorized(req,env))return json({error:"管理密钥不正确或后台尚未配置"},401);
      if(path==="/admin/overview"&&method==="GET")return json(await overview(env));
      if(path==="/admin/review"&&method==="POST")return await review(req,env);
      return json({error:"不存在"},404);
    }
    if(path==="/health"&&method==="GET"){await env.DB.prepare("SELECT 1 FROM submissions LIMIT 1").all();return json({ok:true})}
    if(!path.startsWith("/api/"))return env.ASSETS?env.ASSETS.fetch(req):json({error:"不存在"},404);
    if(method==="OPTIONS"){if(!ALLOWED_ORIGINS.has(req.headers.get("Origin")))return json({error:"来源不允许"},403);return new Response(null,{status:204,headers:cors})}
    if(path==="/api/approved"&&method==="GET")return await approved(req,env,ctx);
    if(!ALLOWED_ORIGINS.has(req.headers.get("Origin")))return json({error:"来源不允许"},403,cors);
    if(path==="/api/submit"&&method==="POST")return await submit(req,env);
    if(path==="/api/visit"&&method==="POST")return await visit(req,env);
    return json({error:"不存在"},404,cors);
  }catch(e){return json({error:"服务暂时不可用，请稍后再试"},503,path.startsWith("/api/")?cors:{})}
}};
