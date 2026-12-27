const $ = id => document.getElementById(id);
const parse = (key, fallback) => { try { return JSON.parse(localStorage.getItem("cisheng."+key)) ?? fallback } catch { return fallback } };
const put = (key,v) => { try { localStorage.setItem("cisheng."+key,JSON.stringify(v)) } catch {} };
const split = v => String(v || "").split(/[\s,，、;；\n]+/).map(x=>x.trim()).filter(Boolean);
const uniq = arr => [...new Set(arr)];
const norm = s => String(s||"").trim().toLowerCase().replace(/[\s・·。！？?!]/g,"");
const categories=["地理","诗人","时代","自然","抽象","时序","物件","人物","哲人","典籍","文化","辞采"];
const names=["地理与场景","物象与名词","文史与典故","气质与神韵"];
let custom = parse("custom",[]);
let favorites = parse("favorites",[]);
let history = parse("history",[]);
let notes = parse("notes",[]);
let draft = parse("draft","");
let mode="search", category="", currentQuery="东北", currentEntry=null, currentGroups=[], catalogPage=0;
let debounce,toastTimer;
function entries(){
 const built=LEXICON.map(x=>({name:x[0],category:x[1],aliases:x[2].split("|"),groups:x.slice(3).map(split),custom:false}));
 return [...custom.map(c=>({...c,custom:true})),...built.filter(e=>!custom.some(c=>norm(c.name)===norm(e.name)))];
}
function flatten(entry){return [entry.name,...entry.aliases,...entry.groups.flat()]}
function known(e,q){return norm(e.name)===q||e.aliases.some(x=>norm(x)===q)}
function matchEntries(query){
 const q=norm(query), all=entries();
 if(!q)return [];
 const score=(e)=>{
   if(norm(e.name)===q) return 1000;
   if(e.aliases.some(a=>norm(a)===q))return 900;
   if(e.groups.flat().some(x=>norm(x)===q))return 500;
   if(norm(e.name).includes(q)||e.aliases.some(x=>norm(x).includes(q)))return 350;
   if(q.length>1&&[e.name,...e.aliases].some(x=>norm(x).length>1&&q.includes(norm(x))))return 325;
   let exactish=e.groups.flat().filter(x=>norm(x).includes(q)||(q.length>1&&norm(x).length>1&&q.includes(norm(x)))).length;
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
 $("stats").textContent=list.length+" 个词条 · "+uniq(list.flatMap(e=>e.groups.flat())).length+" 个联想词";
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
   currentGroups=[0,1,2,3].map((i)=>uniq([...top.map(e=>e.name),...top.flatMap(e=>e.groups[i])]).filter(exclude).slice(0,28));
   const heading=titleBlock(currentQuery,"关联检索", "从 "+matches.length+" 个相近词条延展；不是专门为该词条编写的解释。");
   const bar=element("div","actionbar");bar.append(button("small-action","复制全部",()=>copy(uniq(currentGroups.flat()).join("、"))));heading.append(bar);area.append(heading);
   const strip=element("div","matchstrip");top.forEach(e=>strip.append(button("match",e.name,()=>search(e.name,true))));area.append(strip);
 }else{
   area.append(titleBlock(currentQuery,"尚未收录","当前词库未找到可验证的近邻词条。"));
   const empty=element("div","empty");
   empty.append(element("h3","","让词库多生一词"),element("div","","你可以手动添加此词的联想，也可以尝试更宽泛的词语，例如「诗人」「江南」「春天」。"),button("","创建「"+currentQuery+"」词条",()=>openCustom(currentQuery)));
   area.append(empty);return;
 }
 if(GLOSSES[currentQuery] || (currentEntry && GLOSSES[currentEntry.name])) area.append(element("div","termgloss",GLOSSES[currentQuery] || GLOSSES[currentEntry.name]));
 const grid=element("div","grid");currentGroups.forEach((g,i)=>grid.append(groupCard(names[i],g)));area.append(grid);
 const all=entries(),related=all.map(e=>({e,score:uniq(currentGroups.flat()).filter(w=>known(e,norm(w))||e.groups.flat().includes(w)).length})).filter(x=>x.score&& (!currentEntry||x.e.name!==currentEntry.name)).sort((a,b)=>b.score-a.score).slice(0,10);
 if(related.length){const section=element("div","related");section.append(element("h3","","联想的下一站"));const tags=element("div","tags");related.forEach(x=>tags.append(tag(x.e.name)));section.append(tags);area.append(section)}
 area.append(element("div","hint","词语按写作联想组织，可能包括隐喻与文学延展，不等同于严格的史实或同义词。"));
}
function renderCatalog(view, cat="", page=0){
 mode=view;category=cat;catalogPage=page;currentEntry=null;renderNav();
 const area=$("results");area.replaceChildren();
 const all=entries(),items=view==="favorites"?favorites.map(n=>all.find(e=>e.name===n)).filter(Boolean):view==="category"?all.filter(e=>e.category===cat||(cat==="人物"&&e.category==="哲人")||(cat==="典籍"&&e.category==="文化")):all;
 const label=view==="favorites"?"收藏词条":view==="category"?cat+" · 词库":"词库全览";
 area.append(titleBlock(label,"",items.length+" 个词条"));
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
 ["customPlace","customImage","customLore","customMood"].forEach((id,i)=>$(id).value=existing?existing.groups[i].join("、"):"");
 $("customDialog").showModal();$("customName").focus();
}
$("searchform").addEventListener("submit",e=>{e.preventDefault();search($("search").value,true)});
$("search").addEventListener("input",()=>{const q=$("search").value;$("clear-search").style.display=q?"block":"none";clearTimeout(debounce);debounce=setTimeout(()=>renderSearch(q),140)});
$("clear-search").addEventListener("click",()=>{search("",false);$("search").focus()});
document.querySelectorAll("[data-query]").forEach(b=>b.addEventListener("click",()=>search(b.dataset.query,true)));
document.querySelectorAll(".navbtn[data-view]").forEach(b=>b.addEventListener("click",()=>b.dataset.view==="search"?search($("search").value||"东北",false):renderCatalog(b.dataset.view)));
document.querySelectorAll("[data-category]").forEach(b=>b.addEventListener("click",()=>renderCatalog("category",b.dataset.category)));
$("random").addEventListener("click",()=>{const a=entries().filter(e=>e.name!==currentQuery);search(a[Math.floor(Math.random()*a.length)].name,true)});
$("clearHistory").addEventListener("click",()=>{history=[];put("history",history);renderNav();flash("已清空检索记录")});
$("noteText").value=draft;
$("noteText").addEventListener("input",()=>{draft=$("noteText").value;put("draft",draft);renderNotes()});
$("copyNote").addEventListener("click",()=>copy([notes.join("、"),draft].filter(Boolean).join("\n\n")));
$("clearNote").addEventListener("click",()=>{if((notes.length||draft)&&!confirm("清空当前灵感词与草稿？"))return;notes=[];draft="";$("noteText").value="";put("notes",notes);put("draft",draft);renderNotes()});
$("customTop").addEventListener("click",()=>openCustom(""));
$("cancelCustom").addEventListener("click",()=>$("customDialog").close());
$("customForm").addEventListener("submit",e=>{
 e.preventDefault();const name=$("customName").value.trim();if(!name)return;
 const groups=["customPlace","customImage","customLore","customMood"].map(id=>uniq(split($(id).value)));
 if(!groups.flat().length){flash("至少填写一个联想词");return}
 if(entries().some(x=>norm(x.name)===norm(name)&&!x.custom)&&!confirm("同名内置词条已存在，是否使用你的自建词条覆盖它？"))return;
 custom=[{name,category:$("customCategory").value,aliases:[],groups},...custom.filter(e=>norm(e.name)!==norm(name))];put("custom",custom);$("customDialog").close();search(name,true);flash("词条已保存");
});
document.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="k"){e.preventDefault();$("search").focus();$("search").select()}});
renderNav();search("东北",false);renderNotes();
