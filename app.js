const $ = id => document.getElementById(id);
const parse = (key, fallback) => { try { return JSON.parse(localStorage.getItem("cisheng."+key)) ?? fallback } catch { return fallback } };
const put = (key,v) => { try { localStorage.setItem("cisheng."+key,JSON.stringify(v)) } catch {} };
const split = v => String(v || "").split(/[\s,，、;；\n]+/).map(x=>x.trim()).filter(Boolean);
const uniq = arr => [...new Set(arr)];
const norm = s => String(s||"").trim().toLowerCase().replace(/[\s・·。！？?!]/g,"");
const categories=["地理","诗人","时代","自然","抽象","时序","物件","人物","哲人","典籍","文化","辞采"];
const names=["地理与场景","物象与名词","文史与典故","气质与神韵","列锦与意象组合","象征与联想跳跃"];
const API = typeof CISHENG_API === "string" ? CISHENG_API.replace(/\/$/,"") : "";
const custom = parse("custom",[]); // legacy private entries; never uploaded or counted as public
let publicEntries=[],cachedEntries=[],wordIndex=new Map(),totalWords=0;
let favorites = parse("favorites",[]);
let history = parse("history",[]);
let notes = parse("notes",[]);
let draft = parse("draft","");
let mode="catalog", category="", currentQuery="", currentEntry=null, currentGroups=[], catalogPage=0;
let debounce,toastTimer;
// Locale-aware Chinese pinyin collation, including newly approved server entries.
const pinyinCollator=new Intl.Collator("zh-Hans-CN-u-co-pinyin",{sensitivity:"base",numeric:true});
// Correct the leading pronunciation of familiar polyphonic terms when the
// underlying character collation would otherwise use a different reading.
const pinyinSortAliases={"长安":"常安","长江":"常江","长夜":"常夜","长白山":"常白山","长空":"常空","长衫":"常衫","长春":"常春","长亭":"常亭","重逢":"崇逢","重生":"崇生","重庆":"崇庆","乐府":"岳府","薄暮":"博暮","行路难":"兴路难"};
const compareNames=(a,b)=>pinyinCollator.compare(pinyinSortAliases[a.name]||a.name,pinyinSortAliases[b.name]||b.name)||((a.name>b.name)-(a.name<b.name));
function rebuildEntries(){
 const map=new Map();
 const add=e=>{
   if(!e.name||!categories.includes(e.category))return;
   const key=norm(e.name),old=map.get(key);
   const groups=Array.from({length:6},(_,i)=>uniq((e.groups[i]||[]).filter(Boolean)));
   if(old){old.aliases=uniq([...old.aliases,...e.aliases]);old.groups=old.groups.map((g,i)=>uniq([...g,...groups[i]]));return}
   map.set(key,{name:e.name,category:e.category,aliases:uniq(e.aliases.filter(Boolean)),groups});
 };
 LEXICON.forEach(x=>add({name:x[0],category:x[1],aliases:x[2].split("|"),groups:x.slice(3).map(split)}));
 if(typeof DEEP_ROWS==="string")for(const row of DEEP_ROWS.trim().split("\n")) {
   const x=row.split("|");if(x.length!==9)continue;
   add({name:x[0],category:x[1],aliases:split(x[2]),groups:x.slice(3).map(split)});
 }
 publicEntries.forEach(add);
 cachedEntries=[...map.values()];wordIndex=new Map();
 for(const e of cachedEntries){
   e.nameKey=norm(e.name);e.aliasKeys=e.aliases.map(norm);
   e.termKeys=uniq(e.groups.flat().map(norm));e.termSet=new Set(e.termKeys);
   for(const w of new Set([e.nameKey,...e.aliasKeys,...e.termKeys])){
     if(!wordIndex.has(w))wordIndex.set(w,[]);
     wordIndex.get(w).push(e);
   }
 }
 totalWords=uniq(cachedEntries.flatMap(e=>e.groups.flat())).length;
}
const entries=()=>cachedEntries;
function recommendHome(){
 const previous=parse("lastRecommendations",[]),last=new Set(Array.isArray(previous)?previous:[]);
 const fresh=entries().filter(e=>!last.has(e.name));
 const deep=fresh.filter(e=>e.groups[4].length&&e.groups[5].length);
 const chosen=[],used=new Set();
 for(const b of document.querySelectorAll("[data-query]")){
   const available=deep.filter(e=>!chosen.includes(e));
   let pool=available.filter(e=>!used.has(e.category));
   if(!pool.length)pool=available;
   if(!pool.length)pool=fresh.filter(e=>!chosen.includes(e));
   if(!pool.length)pool=entries().filter(e=>!chosen.includes(e));
   if(!pool.length)break;
   const e=pool[Math.floor(Math.random()*pool.length)];
   chosen.push(e);used.add(e.category);b.dataset.query=e.name;b.textContent=e.name;
 }
 put("lastRecommendations",chosen.map(e=>e.name));
}
function flatten(entry){return [entry.name,...entry.aliases,...entry.groups.flat()]}
function known(e,q){return norm(e.name)===q||e.aliases.some(x=>norm(x)===q)}
function matchEntries(query){
 const q=norm(query), all=entries();
 if(!q)return [];
 const score=(e)=>{
   if(e.nameKey===q) return 1000;
   if(e.aliasKeys.includes(q))return 900;
   if(e.termSet.has(q))return 500;
   if(e.nameKey.includes(q)||e.aliasKeys.some(x=>x.includes(q)))return 350;
   if(q.length>1&&[e.nameKey,...e.aliasKeys].some(x=>x.length>1&&q.includes(x)))return 325;
   let exactish=e.termKeys.filter(x=>x.includes(q)||(q.length>1&&x.length>1&&q.includes(x))).length;
   return exactish?100+Math.min(exactish*10,60):0;
 };
 return all.map(e=>({e,s:score(e)})).filter(x=>x.s).sort((a,b)=>b.s-a.s).map(x=>x.e);
}
function element(tag,className,text){const e=document.createElement(tag);if(className)e.className=className;if(text!==undefined)e.textContent=text;return e}
function button(cls,text,on){const b=element("button",cls,text);b.type="button";b.addEventListener("click",on);return b}
function flash(message){$("toast").textContent=message;$("toast").classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(()=>$("toast").classList.remove("show"),2200)}
async function copy(text){
 if(!text.trim()){flash("还没有可复制的内容");return}
 try{await navigator.clipboard.writeText(text)}catch{const ta=element("textarea");ta.value=text;ta.style.position="fixed";ta.style.opacity="0";document.body.append(ta);ta.select();try{if(!document.execCommand("copy"))throw Error()}catch{flash("无法自动复制，请手动选取文字");ta.remove();return}ta.remove()}
 flash("已复制");
}
function addHistory(query){
 const q=query.trim();if(!q)return;
 history=[q,...history.filter(x=>norm(x)!==norm(q))].slice(0,9);put("history",history);renderNav();
}
function renderNav(){
 const list=entries();
 $("navCount").textContent=list.length;
 $("stats").textContent=list.length+" 个词条 · "+totalWords+" 个联想词";
 $("favoriteCount").textContent=favorites.length;
 $("history").replaceChildren();
 if(history.length===0)$("history").append(element("div","recent-empty","还没有检索记录"));
 else history.slice(0,7).forEach(x=>$("history").append(button("navbtn",x,()=>search(x,true))));
 document.querySelectorAll(".navbtn[data-view],.navbtn[data-category]").forEach(b=>b.classList.toggle("active",b.dataset.view===mode || (mode==="category"&&b.dataset.category===category)));
}
function renderNotes(){
 $("noteCount").textContent=notes.length+" 词";
 $("noteTags").replaceChildren();
 $("noteEmpty").style.display=notes.length||draft?"none":"block";
 for(const word of notes){
   const t=element("span","notetag");t.append(element("span","",word),button("","×",()=>toggleNote(word)));t.lastChild.setAttribute("aria-label","移除 "+word);$("noteTags").append(t);
 }
 document.querySelectorAll(".tagadd").forEach(b=>{let on=notes.includes(b.dataset.word);b.classList.toggle("chosen",on);b.textContent=on?"✓":"＋";b.setAttribute("aria-label",(on?"移除 ":"收藏 ")+b.dataset.word);b.title=(on?"移除 ":"加入灵感笺：")+b.dataset.word});
}
function toggleNote(word){
 const had=notes.includes(word);
 notes=had?notes.filter(x=>x!==word):[...notes,word];put("notes",notes);renderNotes();flash(had?"已移除「"+word+"」":"已收入灵感笺");
}
function tag(word){
 const t=element("div","tag");
 const wordBtn=button("tagword",word,()=>search(word,true));wordBtn.title=GLOSSES[word] || "联想「"+word+"」";
 const a=button("tagadd",notes.includes(word)?"✓":"＋",()=>toggleNote(word));a.dataset.word=word;a.classList.toggle("chosen",notes.includes(word));a.setAttribute("aria-label","加入灵感笺 "+word);
 t.append(wordBtn,a);return t;
}
function titleBlock(name,label,subtitle){
 const block=element("div","resulttitle"),left=element("div");
 const line=element("div","titleline");line.append(element("h2","",name));if(label)line.append(element("span","topic-badge",label));left.append(line);
 if(subtitle)left.append(element("div","sub",subtitle));block.append(left);return block;
}
function groupCard(label, words){
 const g=element("article","group"),head=element("div","group-title");
 head.append(element("h3","",label),element("span","",words.length+" 词"));g.append(head);
 const t=element("div","tags");if(words.length===0)t.append(element("div","sub","尚无联想词"));else words.forEach(x=>t.append(tag(x)));g.append(t);return g;
}
function favorite(name){
 if(favorites.includes(name))favorites=favorites.filter(x=>x!==name);
 else favorites=[name,...favorites];put("favorites",favorites);renderNav();renderSearch(currentQuery);flash(favorites.includes(name)?"已收藏词条":"已取消收藏");
}
function renderSearch(query){
 currentQuery=query.trim();mode="search";renderNav();
 const area=$("results");area.replaceChildren();currentEntry=null;currentGroups=[];
 if(!currentQuery){renderCatalog("catalog");return}
 if(categories.includes(currentQuery)&&!entries().some(e=>norm(e.name)===norm(currentQuery))){renderCatalog("category",currentQuery);return}
 const q=norm(currentQuery), matches=matchEntries(currentQuery);
 const exact=matches.find(e=>norm(e.name)===q)||matches.find(e=>known(e,q));
 if(exact){
   currentEntry=exact;currentGroups=exact.groups;
   const all=uniq(currentGroups.flat());
   const alt=exact.aliases.length?exact.aliases.slice(0,4).join(" · "):"";
   const heading=titleBlock(exact.name,exact.category,all.length+" 个联想词"+(alt?"  ·  "+alt:""));
   const controls=element("div","actionbar");
   controls.append(button("small-action"+(favorites.includes(exact.name)?" on":""),favorites.includes(exact.name)?"★ 已收藏":"☆ 收藏",()=>favorite(exact.name)),button("small-action","复制全部",()=>copy(all.join("、"))));
   heading.append(controls);area.append(heading);
   const related=matches.filter(e=>e.name!==exact.name).slice(0,5);
   if(related.length){
     const strip=element("div","matchstrip");
     related.forEach(e=>strip.append(button("match",e.name,()=>search(e.name,true))));
     area.append(strip);
   }
 } else if(matches.length){
   const top=matches.slice(0,5);
   const exclude = w => norm(w)!==q;
   currentGroups=names.map((_,i)=>uniq([...(i<4?top.map(e=>e.name):[]),...top.flatMap(e=>e.groups[i])]).filter(exclude).slice(0,i<4?35:24));
   const heading=titleBlock(currentQuery,"关联检索", "从 "+matches.length+" 个相近词条延展；不是专门为该词条编写的解释。");
   const bar=element("div","actionbar");bar.append(button("small-action","复制全部",()=>copy(uniq(currentGroups.flat()).join("、"))));heading.append(bar);area.append(heading);
   const strip=element("div","matchstrip");top.forEach(e=>strip.append(button("match",e.name,()=>search(e.name,true))));area.append(strip);
 }else{
   area.append(titleBlock(currentQuery,"尚未收录","当前词库未找到可验证的近邻词条。"));
   const empty=element("div","empty");
   empty.append(element("h3","","让词库多生一词"),element("div","","你可以投稿此词的联想，审核后将公开收录；也可以尝试更宽泛的词语，例如「诗人」「江南」「春天」。"),button("","投稿「"+currentQuery+"」词条",()=>openCustom(currentQuery)));
   area.append(empty);return;
 }
 if(GLOSSES[currentQuery] || (currentEntry && GLOSSES[currentEntry.name])) area.append(element("div","termgloss",GLOSSES[currentQuery] || GLOSSES[currentEntry.name]));
 const grid=element("div","grid");currentGroups.forEach((g,i)=>{if(g.length)grid.append(groupCard(names[i],g))});area.append(grid);
 const scores=new Map();for(const w of uniq(currentGroups.flat().map(norm)))for(const e of wordIndex.get(w)||[])if(!currentEntry||e.name!==currentEntry.name)scores.set(e,(scores.get(e)||0)+1);
 const related=[...scores].map(([e,score])=>({e,score})).sort((a,b)=>b.score-a.score).slice(0,10);
 if(currentGroups.slice(4).every(g=>!g.length)){
   const ideas=uniq(related.slice(0,4).flatMap(x=>x.e.groups[4])).slice(0,16);
   if(ideas.length){const section=element("div","related");section.append(element("h3","","从相邻主题延伸的意象"));const tags=element("div","tags");ideas.forEach(w=>tags.append(tag(w)));section.append(tags);area.append(section)}
 }
 if(related.length){const section=element("div","related");section.append(element("h3","","联想的下一站"));const tags=element("div","tags");related.forEach(x=>tags.append(tag(x.e.name)));section.append(tags);area.append(section)}
 area.append(element("div","hint","词语按写作联想组织，可能包括隐喻与文学延展，不等同于严格的史实或同义词。"));
}
function renderCatalog(view, cat="", page=0){
 mode=view;category=cat;catalogPage=page;currentEntry=null;renderNav();
 const area=$("results");area.replaceChildren();
 const all=entries(),items=(view==="favorites"?favorites.map(n=>all.find(e=>e.name===n)).filter(Boolean):view==="category"?all.filter(e=>e.category===cat||(cat==="人物"&&e.category==="哲人")||(cat==="典籍"&&e.category==="文化")):[...all]).sort(compareNames);
 const label=view==="favorites"?"收藏词条":view==="category"?cat+" · 词库":"词库全览";
 area.append(titleBlock(label,"",items.length+" 个词条 · 按拼音排序"));
 if(!items.length){let empty=element("div","empty","尚未收藏。检索一个词条，点击「☆ 收藏」即可在这里找回。");area.append(empty);return}
 const grid=element("div","catalog");
 const pageSize=64, pageCount=Math.max(1,Math.ceil(items.length/pageSize));catalogPage=Math.max(0,Math.min(page,pageCount-1));
 for(const e of items.slice(catalogPage*pageSize,(catalogPage+1)*pageSize)){const b=button("","",()=>search(e.name,true));b.append(element("span","",e.name),element("small","",e.category));grid.append(b)}
 area.append(grid);
 if(pageCount>1){const pager=element("div","pager");const prev=button("","上一页",()=>renderCatalog(view,cat,catalogPage-1));prev.disabled=catalogPage===0;const next=button("","下一页",()=>renderCatalog(view,cat,catalogPage+1));next.disabled=catalogPage===pageCount-1;pager.append(prev,element("span","",(catalogPage+1)+" / "+pageCount),next);area.append(pager)}
}
function search(query,commit){
 clearTimeout(debounce);query=query.trim();$("search").value=query;$("clear-search").style.display=query?"block":"none";
 if(commit&&query)addHistory(query);
 renderSearch(query);
}
function openCustom(name=""){
 const existing=custom.find(e=>norm(e.name)===norm(name));
 $("customName").value=name;
 $("customCategory").replaceChildren();
 categories.forEach(c=>{const opt=element("option","",c);opt.value=c;$("customCategory").append(opt)});
 if(existing)$("customCategory").value=existing.category;
 ["customPlace","customImage","customLore","customMood","customCluster","customLeap"].forEach((id,i)=>$(id).value=existing?(existing.groups[i]||[]).join("、"):"");
 $("customAlias").value="";$("customSource").value="";$("customPermission").checked=false;$("submitStatus").textContent=API?"投稿经审核后才加入公开词库。":"在线投稿服务暂未连接；请稍后再试。";
 $("customDialog").showModal();$("customName").focus();
}
$("searchform").addEventListener("submit",e=>{e.preventDefault();search($("search").value,true)});
$("search").addEventListener("input",()=>{const q=$("search").value;$("clear-search").style.display=q?"block":"none";clearTimeout(debounce);debounce=setTimeout(()=>renderSearch(q),140)});
$("clear-search").addEventListener("click",()=>{search("",false);$("search").focus()});
document.querySelectorAll("[data-query]").forEach(b=>b.addEventListener("click",()=>search(b.dataset.query,true)));
document.querySelectorAll(".navbtn[data-view]").forEach(b=>b.addEventListener("click",()=>b.dataset.view==="search"?search($("search").value,false):renderCatalog(b.dataset.view)));
document.querySelectorAll("[data-category]").forEach(b=>b.addEventListener("click",()=>renderCatalog("category",b.dataset.category)));
$("random").addEventListener("click",()=>{const a=entries().filter(e=>e.name!==currentQuery);search(a[Math.floor(Math.random()*a.length)].name,true)});
$("clearHistory").addEventListener("click",()=>{history=[];put("history",history);renderNav();flash("已清空检索记录")});
$("noteText").value=draft;
$("noteText").addEventListener("input",()=>{draft=$("noteText").value;put("draft",draft);renderNotes()});
$("copyNote").addEventListener("click",()=>copy([notes.join("、"),draft].filter(Boolean).join("\n\n")));
$("clearNote").addEventListener("click",()=>{if((notes.length||draft)&&!confirm("清空当前灵感词与草稿？"))return;notes=[];draft="";$("noteText").value="";put("notes",notes);put("draft",draft);renderNotes()});
$("customTop").addEventListener("click",()=>openCustom(""));
$("cancelCustom").addEventListener("click",()=>$("customDialog").close());
$("customForm").addEventListener("submit",async e=>{
 e.preventDefault();const name=$("customName").value.trim();if(!name)return;
 const groups=["customPlace","customImage","customLore","customMood","customCluster","customLeap"].map(id=>uniq(split($(id).value)));
 if(groups.flat().length<3){$("submitStatus").textContent="至少填写三个联想词或意象。";return}
 if(!API){$("submitStatus").textContent="服务器尚未连接，本次投稿未提交，请保留文字稍后重试。";return}
 const b=$("submitCustom");b.disabled=true;$("submitStatus").textContent="正在提交审核……";
 try{
   const res=await fetch(API+"/api/submit",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name,category:$("customCategory").value,aliases:split($("customAlias").value),groups,source:$("customSource").value,permission:$("customPermission").checked,honeypot:$("customTrap").value})});
   const result=await res.json();if(!res.ok)throw Error(result.error||"服务器暂不可用");
   $("customDialog").close();flash("投稿已进入审核队列，批准后公开收录");
 }catch(err){$("submitStatus").textContent=err.message||"提交失败，请稍后重试"}finally{b.disabled=false}
});
document.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="k"){e.preventDefault();$("search").focus();$("search").select()}});
async function loadApproved(){
 if(!API)return;
 try{
   let next="",results=[];
   for(let i=0;i<25;i++){
     const res=await fetch(API+"/api/approved?after="+encodeURIComponent(next));
     if(!res.ok)throw Error("fetch failed");
     const v=await res.json();results.push(...(v.entries||[]));next=v.next;if(!next)break;
   }
   if(results.length){publicEntries=results;rebuildEntries();if(mode==="search")renderSearch(currentQuery);else renderCatalog(mode,category,catalogPage);renderNotes()}
 }catch{} // bundled lexicon remains usable when community API is unavailable
}
function privacyUpdate(){
 const opt=parse("analyticsOptOut",false);
 $("privacyToggle").textContent=opt?"恢复匿名访问统计":"停用匿名访问统计";
 return opt;
}
$("privacyToggle").addEventListener("click",()=>{const opt=parse("analyticsOptOut",false);put("analyticsOptOut",!opt);privacyUpdate();flash(!opt?"已停用匿名统计":"已恢复匿名统计，下次访问生效")});
async function recordVisit(){
 if(!API||privacyUpdate())return;
 let newVisit=true;try{newVisit=!sessionStorage.getItem("cisheng.visit");sessionStorage.setItem("cisheng.visit","1")}catch{}
 let referrer="";try{referrer=document.referrer?new URL(document.referrer).hostname:""}catch{}
 try{await fetch(API+"/api/visit",{method:"POST",headers:{"Content-Type":"text/plain"},body:JSON.stringify({newVisit,referrer}),keepalive:true})}catch{}
}
rebuildEntries();recommendHome();search("",false);renderNotes();privacyUpdate();loadApproved();recordVisit();
