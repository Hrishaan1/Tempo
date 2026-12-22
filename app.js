(() => {'use strict';
const STORE='tempo.schedule.v4',DAY=86400000,DEF_BREAK=10,DEF_START=420,DEF_END=1320;
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const frameStart=()=>state.settings.frameStart,frameEnd=()=>state.settings.frameEnd;
// Maps a minute of the day to a percentage of the schedule height, from the frame start to the frame end.
function timeAxisPercent(min,START,END){return (min-START)/(END-START)*100}
const breakLen=()=>state.settings.breakLength;
const CURRENT_BLOCK_WINDOW=5;
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const minToHM=m=>`${pad(Math.floor(m/60)%24)}:${pad(m%60)}`;
const hmToMin=v=>{const m=/^(\d{1,2}):(\d{2})$/.exec(String(v||'').trim());return m?(+m[1]%24)*60+ +m[2]:NaN};
const GREETINGS=[
  ['Make time','feel possible.'],
  ['Less rush,','more room.'],
  ['Steal back',"your day."],
  ['One block','at a time.'],
  ['Slow down,','on purpose.'],
  ['Find the','breathing room.'],
  ['Make room','for what matters.'],
  ['Your time,','in your hands.'],
  ['Take it','one thing at a time.'],
  ['Protect','your peace.'],
  ['Give the day','a little air.'],
  ['Small blocks,','bigger calm.']
];
const pad=n=>String(n).padStart(2,'0');
const dateKey=d=>`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const parseDate=k=>{const[y,m,d]=k.split('-').map(Number);return new Date(y,m-1,d,12)};
const todayKey=()=>dateKey(new Date());
const uid=()=>crypto?.randomUUID?.()||`tempo-${Date.now()}-${Math.random().toString(16).slice(2)}`;
const minsLabel=n=>{const h=Math.floor(n/60),m=n%60;return`${h%12||12}:${pad(m)} ${h>=12?'PM':'AM'}`};
const durationLabel=m=>`${Math.floor(m/60)}h ${m%60}m`;
const TODO_META={
  peach:{label:'Homework',mins:60},
  lilac:{label:'Study',mins:60},
  aqua:{label:'Reset',mins:30},
  lime:{label:'Activity',mins:45}
};
const CATEGORY_KEYS=['peach','lilac','aqua','lime'];
const DEFAULT_THEME='plum';
const THEMES=[
  {id:'plum',name:'Plum',tag:'Cozy purple',shell:'#291633',accent:'#c8ff3d'},
  {id:'midnight',name:'Midnight',tag:'Deep blue',shell:'#131d33',accent:'#6fe3ff'},
  {id:'forest',name:'Forest',tag:'Calm green',shell:'#12241a',accent:'#b6f24d'},
  {id:'ember',name:'Ember',tag:'Warm amber',shell:'#2a1610',accent:'#ffb347'},
  {id:'sakura',name:'Sakura',tag:'Soft pink',shell:'#2a1424',accent:'#ff8fc7'},
  {id:'slate',name:'Slate',tag:'Cool teal',shell:'#162023',accent:'#6ff0c8'},
  {id:'cobalt',name:'Cobalt',tag:'Bold blue',shell:'#14204a',accent:'#ffe066'},
  {id:'violet',name:'Violet',tag:'Royal violet',shell:'#221347',accent:'#f0b6ff'},
  {id:'noir',name:'Noir',tag:'Clean monochrome',shell:'#16181c',accent:'#f2f4f7'},
  {id:'neon',name:'Neon',tag:'Electric magenta',shell:'#1a1130',accent:'#ff7ad9'},
  {id:'crimson',name:'Crimson',tag:'Deep crimson',shell:'#33111d',accent:'#ff7f8e'},
  {id:'honey',name:'Honey',tag:'Golden honey',shell:'#2a1f08',accent:'#ffd24a'},
  {id:'glacier',name:'Glacier',tag:'Icy blue',shell:'#11263a',accent:'#a8e4ff'},
  {id:'olive',name:'Olive',tag:'Earthy olive',shell:'#1c2412',accent:'#d8e86a'}
];
const CAT_COLORS=['#ffb292','#ff9d7a','#ffd166','#c8ff3d','#9ce9df','#7fd4ff','#9db4ff','#d4b0ff','#ff8fc7','#ff6b9d'];
const catVar=k=>k==='lime'?'--cat-lime':'--'+k;
const themeById=id=>THEMES.find(t=>t.id===id)||THEMES[0];
function defaultCategories(){
  const out={};
  CATEGORY_KEYS.forEach(k=>out[k]={name:TODO_META[k].label,color:''});
  return out;
}
function normCategories(raw){
  const out={};
  CATEGORY_KEYS.forEach(k=>{
    const c=(raw&&raw[k])||{};
    const name=typeof c.name==='string'&&c.name.trim()?c.name.trim().slice(0,24):TODO_META[k].label;
    const color=typeof c.color==='string'&&/^#[0-9a-fA-F]{6}$/.test(c.color)?c.color:'';
    out[k]={name:name,color:color};
  });
  return out;
}
const catName=k=>state.settings.categories[k]?.name||TODO_META[k].label;

function validEvent(e){
  if(!e||typeof e.id!=='string'||typeof e.title!=='string')return false;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(e.date))return false;
  if(!Number.isInteger(e.start)||!Number.isInteger(e.end))return false;
  if(e.start<0||e.end>1440||e.end<=e.start)return false;
  if(!['peach','lilac','aqua','lime'].includes(e.color))return false;
  if(!['once','daily','weekdays','weekly'].includes(e.repeat||'once'))return false;
  if(e.excludedDates&&!Array.isArray(e.excludedDates))return false;
  if(e.overrides&&typeof e.overrides!=='object')return false;
  if(e.locked!==undefined&&typeof e.locked!=='boolean')return false;
  return true;
}

function validTodo(t){
  if(!t||typeof t.id!=='string'||typeof t.title!=='string')return false;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(t.date))return false;
  if(!['peach','lilac','aqua','lime'].includes(t.color))return false;
  if(!Number.isInteger(t.mins)||t.mins<5||t.mins>720)return false;
  return true;
}

function validAllDay(a){
  if(!a||typeof a.id!=='string'||typeof a.title!=='string')return false;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(a.date))return false;
  if(!['once','daily','weekdays','weekly'].includes(a.repeat||'once'))return false;
  if(a.excludedDates&&!Array.isArray(a.excludedDates))return false;
  return true;
}

function validTemplate(t){
  if(!t||typeof t.id!=='string'||typeof t.name!=='string')return false;
  const name=t.name.trim();
  if(!name||name.length>40)return false;
  if(!Array.isArray(t.blocks)||!t.blocks.length||t.blocks.length>60)return false;
  return t.blocks.every(b=>b&&typeof b.title==='string'&&!!b.title.trim()&&b.title.length<=80
    &&Number.isInteger(b.start)&&Number.isInteger(b.end)&&b.start>=0&&b.end<=1440&&b.end>b.start
    &&['peach','lilac','aqua','lime'].includes(b.color));
}

function load(){
  try{
    const x=JSON.parse(localStorage.getItem(STORE)||'{}');
    const raw=x.settings||{};
    return{
      events:Array.isArray(x.events)?x.events.filter(validEvent):[],
      todos:Array.isArray(x.todos)?x.todos.filter(validTodo):[],
      allDay:Array.isArray(x.allDay)?x.allDay.filter(validAllDay):[],
      templates:Array.isArray(x.templates)?x.templates.filter(validTemplate):[],
      selectedDate:/^\d{4}-\d{2}-\d{2}$/.test(x.selectedDate||'')?x.selectedDate:todayKey(),
      settings:{
        breakLength:Number.isInteger(raw.breakLength)&&raw.breakLength>=0?raw.breakLength:DEF_BREAK,
        frameStart:Number.isInteger(raw.frameStart)&&raw.frameStart>=0&&raw.frameStart<1440?raw.frameStart:DEF_START,
        frameEnd:Number.isInteger(raw.frameEnd)&&raw.frameEnd>raw.frameStart&&raw.frameEnd<=1440?raw.frameEnd:DEF_END,
        theme:typeof raw.theme==='string'?raw.theme:DEFAULT_THEME,
        categories:normCategories(raw.categories)
      }
    };
    }catch{return{events:[],todos:[],allDay:[],templates:[],selectedDate:todayKey(),settings:{breakLength:DEF_BREAK,frameStart:DEF_START,frameEnd:DEF_END,theme:DEFAULT_THEME,categories:defaultCategories()}}}}

let state=load(),activeEvent=null,returnFocus=null,editDate=null,activeType='peach',composerTouched=false;

function save(toCloud=true){
  try{localStorage.setItem(STORE,JSON.stringify(state))}catch{console.log("Couldn't save locally. Check browser storage settings.")}
  if(toCloud&&window.TempoFirebase&&window.TempoFirebase.ready()){
    window._tempoLastCloudSave=Date.now();
    window.TempoFirebase.saveToCloud();
  }
  if(window.TempoNotifications)window.TempoNotifications.scheduleUpdate();
}

function toast(m){
  const e=$('#toast');e.textContent=m;e.classList.add('show');
  clearTimeout(toast.t);toast.t=setTimeout(()=>e.classList.remove('show'),2800);
}

function occurs(e,k){
  if(e.date===k)return true;
  if(e.date>k||e.repeat==='once')return false;
  if(e.excludedDates&&e.excludedDates.includes(k))return false;
  const a=parseDate(e.date),b=parseDate(k);
  return e.repeat==='daily'
    ||(e.repeat==='weekdays'&&b.getDay()>0&&b.getDay()<6)
    ||(e.repeat==='weekly'&&a.getDay()===b.getDay());
}

function eventList(k){
  return state.events.filter(e=>occurs(e,k)).map(e=>{
    if(e.overrides&&e.overrides[k]){
      const o=e.overrides[k];
      const merged={...e,...o,id:e.id,date:e.date,repeat:e.repeat};
      if(o.start!==undefined&&o.end!==undefined){merged.start=o.start;merged.end=o.end}
      if(o.color!==undefined)merged.color=o.color;
      if(o.title!==undefined)merged.title=o.title;
      return merged;
    }
    return e;
  }).sort((a,b)=>a.start-b.start||a.end-b.end);
}

function allDayList(k){
  return state.allDay.filter(a=>occurs(a,k));
}

function dayGaps(k){
  const START=frameStart(),END=frameEnd();
  const iv=eventList(k).map(e=>[e.start,e.end]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  const gaps=[];let cur=START;
  for(const[s,e]of iv){
    if(s>cur)gaps.push([cur,Math.min(s,END)]);
    cur=Math.max(cur,e);
  }
  if(cur<END)gaps.push([cur,END]);
  return gaps.filter(([s,e])=>e-s>=15);
}

function shortTitle(t){t=t.trim();return t.length>20?t.slice(0,19)+'\u2026':t}

function slotContext(k,c){
  const evs=eventList(k);let before=null,after=null;
  for(const e of evs){if(e.end<=c.start)before=e;if(e.start>=c.end&&!after)after=e}
  if(before&&after)return `after ${shortTitle(before.title)}`;
  if(before)return `after ${shortTitle(before.title)}`;
  if(after)return `before ${shortTitle(after.title)}`;
  return c.start<=frameStart()?'from the first break':'an open stretch';
}

function suggestSlots(k,mins,limit=3){
  const grid=15,out=[];
  let cands=[];
  const fits=dayGaps(k).filter(([s,e])=>e-s>=mins);
  for(const[gs,ge]of fits){
    let s=gs;if(s%grid)s+=grid-(s%grid);
    while(s+mins<=ge){cands.push({start:s,end:s+mins,gap:[gs,ge]});s+=grid}
  }
  if(!cands.length){
    const big=dayGaps(k).sort((a,b)=>(b[1]-b[0])-(a[1]-a[0]))[0];
    if(big)cands.push({start:big[0],end:big[1],gap:big,partial:true});
  }
  cands=cands.filter(c=>c.end-c.start>0).sort((a,b)=>a.start-b.start);
  const isToday=k===todayKey(),n=new Date().getHours()*60+new Date().getMinutes();
  const rank=(c)=>isToday&&c.start<n?1:0;
  cands.sort((a,b)=>rank(a)-rank(b)||a.start-b.start);
  const seen=new Set();
  for(const c of cands){if(seen.has(c.start))continue;seen.add(c.start);out.push(c);if(out.length>=limit)break}
  return out;
}

function bestSlot(k,mins){return suggestSlots(k,mins,1)[0]||null}

function scheduleTodo(t,slot=null){
  const src=state.todos.find(x=>x.id===t.id);if(!src)return;
  if(src.scheduled&&src.eventId&&state.events.some(e=>e.id===src.eventId)){console.log('Already scheduled \u2014 check it off when it\u2019s done.');return}
  if(!slot)slot=bestSlot(src.date,src.mins);
  if(!slot){console.log('No open spot today to fit this in \u2014 free up some time first.');return}
  const s=slot.start,e=Math.min(s+src.mins,slot.end);
  const ev={id:uid(),todoId:src.id,title:src.title,date:src.date,start:s,end:e,color:src.color,repeat:'once',excludedDates:[],overrides:{}};
  state.events.push(ev);
  src.scheduled=true;src.eventId=ev.id;
  save();render();
  console.log(`Scheduled \u201c${shortTitle(src.title)}\u201d for ${minsLabel(s)} \u2013 ${minsLabel(e)}.`);
}

function todoDone(t){return !!(t&&t.done)}

function toggleTodoDone(id){
  const t=state.todos.find(x=>x.id===id);if(!t)return;
  t.done=!t.done;
  const wasDone=t.done;
  save();render();
  if(wasDone){
    console.log(`Checked off \u201c${shortTitle(t.title)}\u201d \u2014 nice work.`);
    confetti();
  }
}

function confetti(origin=null){
  const layer=document.createElement('div');
  layer.className='confetti-layer';
  document.body.appendChild(layer);
  const cs=getComputedStyle(document.documentElement);
  const colors=['--lime','--peach','--lilac','--aqua','--accent-2'].map(v=>cs.getPropertyValue(v).trim());
  const W=window.innerWidth,H=window.innerHeight;
  const count=W<480?70:100;
  const SCALE=4;
  const ps=[];
  for(let i=0;i<count;i++){
    const el=document.createElement('i');
    const circle=Math.random()<0.3;
    const size=5+Math.random()*6;
    el.className=circle?'circle':'';
    el.style.width=size+'px';
    el.style.height=(circle?size:size*0.55)+'px';
    el.style.background=colors[Math.floor(Math.random()*colors.length)];
    layer.appendChild(el);
    ps.push({
      el,
      x:Math.random()*W,
      y:H+10,
      vx:(Math.random()-0.5)*7,
      velocity:10+Math.random()*10,
      rot:Math.random()*360,
      vr:(Math.random()-0.5)*18
    });
  }
  const GRAVITY=0.5;
  function step(){
    let alive=0;
    for(const p of ps){
      p.y-=p.velocity*SCALE;
      p.velocity-=GRAVITY;
      p.x+=p.vx;
      p.rot+=p.vr;
      if(p.y<H+50)alive++;
      p.el.style.transform=`translate3d(${p.x}px,${p.y}px,0) rotate(${p.rot}deg)`;
    }
    if(alive)requestAnimationFrame(step);
    else layer.remove();
  }
  requestAnimationFrame(step);
}

function releaseTodoForEvent(id){
  const t=state.todos.find(x=>x.eventId===id);
  if(t){delete t.scheduled;delete t.eventId;delete t.done}
}

function setOccurrenceTimes(src,k,start,end){
  start=Math.round(start);end=Math.round(end);
  if(src.repeat==='once'){src.start=start;src.end=end;return}
  if(!src.overrides)src.overrides={};
  src.overrides[k]={...(src.overrides[k]||{}),start,end};
}

function isCurrentBlock(occ,now=new Date()){
  if(state.selectedDate!==todayKey())return false;
  const minutes=now.getHours()*60+now.getMinutes();
  return minutes>=occ.start+CURRENT_BLOCK_WINDOW&&minutes<=occ.end+CURRENT_BLOCK_WINDOW;
}

function applyBreaks(){  const k=state.selectedDate;
  const START=frameStart(),END=frameEnd(),brk=breakLen();
  const occ=eventList(k);
  const locked=occ.filter(e=>e.locked).sort((a,b)=>a.start-b.start||a.end-b.end);
  const movable=occ.filter(e=>!e.locked).sort((a,b)=>a.start-b.start||a.end-b.end);
  const spans=[];let cur=START;
  for(const l of locked){
    if(l.start>cur)spans.push([cur,Math.min(l.start,END)]);
    cur=Math.max(cur,l.end);
  }
  if(cur<END)spans.push([cur,END]);
  let si=0,cursor=spans.length?spans[0][0]:END;
  const spanEnd=()=>si<spans.length?spans[si][1]:END;
  let placed=0;
  for(const m of movable){
    const dur=m.end-m.start;
    if(dur<=0)continue;
    while(si<spans.length&&cursor+dur>spanEnd()){si++;cursor=si<spans.length?spans[si][0]:END}
    if(si>=spans.length||cursor+dur>frameEnd())continue;
    const src=state.events.find(x=>x.id===m.id);
    if(!src)continue;
    setOccurrenceTimes(src,k,cursor,cursor+dur);
    cursor+=dur+brk;placed++;
  }
  if(placed){save();render();console.log(placed===movable.length?`Added ${brk}-min breaks between your blocks.`:`Spaced out ${placed} block${placed===1?'':'s'} \u2014 some couldn\u2019t fit.`)}
  return placed;
}

function giveMe15(occ){
  const k=state.selectedDate,END=frameEnd();
  const all=eventList(k);
  const idx=all.findIndex(x=>x.id===occ.id);
  if(idx<0)return false;
  const sel=all[idx];
  if(sel.locked||sel.end+15>END){console.log(sel.locked?'Locked blocks never move.':'No room to push it later.');return false}
  const extending=isCurrentBlock(sel);
  const plans=[{b:sel,start:extending?sel.start:sel.start+15,end:sel.end+15}];
  let cursor=sel.end+15;
  for(let j=idx+1;j<all.length;j++){
    const b=all[j];
    if(b.start>=cursor)break;
    if(b.locked){console.log('Can\u2019t push past a locked block.');return false}
    const d=b.end-b.start;
    if(cursor+d>END){console.log('No room to push it later.');return false}
    plans.push({b,start:cursor,end:cursor+d});
    cursor+=d;
  }
  for(const p of plans){
    const src=state.events.find(x=>x.id===p.b.id);
    if(!src)continue;
    setOccurrenceTimes(src,k,p.start,p.end);
  }
  save();render();
  console.log(extending
    ?'Added 15 min \u2014 extended this block and pushed '+(plans.length-1)+' following block'+(plans.length===2?'':'s')+'.'
    :'Gave you 15 min \u2014 pushed '+plans.length+' block'+(plans.length===1?'':'s')+'.');
  return true;
}

function fmt(k,long=false){
  return parseDate(k).toLocaleDateString(undefined,long
    ?{weekday:'long',month:'long',day:'numeric'}
    :{weekday:'short',month:'short',day:'numeric'});
}

function esc(v){const s=document.createElement('span');s.textContent=v;return s.innerHTML}

let daysWindow=null;
const DAYS_SPAN=17;

function renderDays(){
  const sel=state.selectedDate;
  const prevIdx=daysWindow?daysWindow.indexOf(sel):-1;
  const base=parseDate(sel).getTime();
  daysWindow=[];
  for(let i=-2;i<DAYS_SPAN-2;i++)daysWindow.push(dateKey(new Date(base+i*DAY)));
  const track=document.createElement('div');
  track.className='days-track';
  track.innerHTML=daysWindow.map(k=>{
    const d=parseDate(k),yes=k===sel;
    return`<button data-date="${k}" class="${yes?'selected':''}" ${yes?'aria-current="date"':''}><span>${d.toLocaleDateString(undefined,{weekday:'short'}).toUpperCase()}</span><b>${d.getDate()}</b></button>`;
  }).join('');
  const nav=$('#days');
  nav.innerHTML='';nav.append(track);
  const step=(track.children[0]?.clientWidth||0)+6,to=0,from=prevIdx>=0?step*(prevIdx-2):0;
  track.style.transition='none';
  track.style.transform=`translateX(${from}px)`;
  if(prevIdx>=0&&prevIdx!==2){
    void track.getBoundingClientRect();
    track.style.transition='transform .45s cubic-bezier(.22,1,.36,1)';
    track.style.transform=`translateX(${to}px)`;
  }
  renderDateLabel();
}

function timeGreeting(){
  const h=new Date().getHours();
  if(h>=16&&h<18)return 'Good evening';
  if(h>=18||h<3)return 'Good night';
  if(h>=12)return 'Good afternoon';
  return 'Good morning';
}

function userGreetingName(){
  const fb=window.TempoFirebase;
  let name=null;
  if(fb&&typeof fb.getCurrentUserName==='function')name=fb.getCurrentUserName();
  if(name)return String(name).trim().split(/\s+/)[0].trim();
  let email=null;
  if(fb&&typeof fb.getCurrentUserEmail==='function')email=fb.getCurrentUserEmail();
  if(!email)return null;
  const fromEmail=String(email).split('@')[0].replace(/[._-]+/g,' ').replace(/\b\w/g,c=>c.toUpperCase()).trim();
  return fromEmail||null;
}

function renderDateLabel(){
  const name=userGreetingName();
  const base=fmt(state.selectedDate,true).toUpperCase();
  $('#dateLabel').textContent=(name?`${timeGreeting()}, ${name} \u00b7 `:'')+base;
}

// Only blocks that collide share the column: each colliding group gets side-by-side
// lanes (c) and a lane count (cols), so a block with no overlap keeps the full width.
function overlapColumns(all){
  const lanes=new Map();
  let group=[],groupEnd=-1,cols=[];
  const closeGroup=()=>{
    const total=cols.length;
    group.forEach(([e,c])=>lanes.set(e,{c,cols:total}));
    group=[];groupEnd=-1;cols=[];
  };
  all.forEach(e=>{
    if(group.length&&e.start>=groupEnd)closeGroup();
    let c=0;while(cols[c]!==undefined&&cols[c]>e.start)c++;
    cols[c]=e.end;
    group.push([e,c]);
    groupEnd=Math.max(groupEnd,e.end);
  });
  if(group.length)closeGroup();
  return lanes;
}

function renderTimeline(){
  const START=frameStart(),END=frameEnd();
  const all=eventList(state.selectedDate);
  const lanes=overlapColumns(all);
  const box=$('#events');box.innerHTML='';
  $('#blockCount').textContent=`${all.length} block${all.length===1?'':'s'}`;
  $('#emptyState').hidden=!!all.length;
  all.forEach((e,i)=>{
    const s=Math.max(e.start,START),en=Math.min(e.end,END);
    if(en<=s)return;
    const b=document.createElement('button');
    const top=timeAxisPercent(s,START,END);
    const h=Math.max(2.8,timeAxisPercent(en,START,END)-top);
    const pos=lanes.get(e)||{c:0,cols:1},cols=pos.cols,lane=pos.c;
    b.className=`event ${e.color}${e.locked?' locked':''}${e.todoId&&todoDone(state.todos.find(x=>x.id===e.todoId))?' done':''}${cols>1?' narrow':''}`;
    b.style.cssText=`top:${top}%;height:${h}%;left:calc(${lane/cols*100}% + 5px);width:calc(${100/cols}% - 7px);animation-delay:${i*45}ms`;
    b.innerHTML=`<b>${esc(e.title)}${e.repeat!=='once'?' <em>\u21bb</em>':''}<i class="lock-flag" title="Locked in place">${e.locked?'\u2298':''}</i></b><small>${minsLabel(e.start)} \u2013 ${minsLabel(e.end)}</small>`;
    b.onclick=()=>openDetail({...e,occurrenceDate:state.selectedDate});
    box.append(b);
  });
  updateNowLine();
}

function updateNowLine(){
  const START=frameStart(),END=frameEnd();
  const now=new Date(),n=now.getHours()*60+now.getMinutes();
  const yes=state.selectedDate===todayKey()&&n>=START&&n<=END;
  $('#nowLine').hidden=!yes;
  if(yes){$('#nowLine').style.top=`${timeAxisPercent(n,START,END)}%`;$('#nowLine span').textContent=minsLabel(n)}
}

function startNowTicker(){
  const tick=()=>{
    updateNowLine();
    const now=new Date();
    const delay=60000-(now.getSeconds()*1000+now.getMilliseconds());
    setTimeout(tick,Math.max(1000,delay));
  };
  tick();
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)updateNowLine()});
}

function renderStats(){
  const START=frameStart(),END=frameEnd();
  const mins=eventList(state.selectedDate).reduce((n,e)=>n+e.end-e.start,0);
  const free=END-START-mins;
  $('#freeTime').textContent=free>0?`${durationLabel(free)} to recharge`:'Full day \u2014 you\u2019ve got this.';
  $('#budgetText').textContent=mins?`${durationLabel(mins)} protected for what matters.`:'Your plan has room to breathe.';
  const pct=Math.max(0,Math.min(100,mins/(END-START)*100));
  $('#budgetRing').style.setProperty('--budget-pct',`${pct}%`);
  let total=0,bars='';
  for(let i=0;i<7;i++){
    const k=dateKey(new Date(parseDate(todayKey()).getTime()+i*DAY));
    const m=eventList(k).reduce((n,e)=>n+e.end-e.start,0);
    total+=m;
    bars+=`<i class="${k===state.selectedDate?'active':''}" style="height:${Math.max(8,m/(END-START)*100)}%"></i>`;
  }
  $('#weekTotal').textContent=durationLabel(total);
  $('#barChart').innerHTML=bars;
}

let allDayAdding=false;

function renderAllDay(){
  const k=state.selectedDate,list=allDayList(k);
  const box=$('#allDayBanner');if(!box)return;
  box.innerHTML='';
  list.forEach(a=>{
    const chip=document.createElement('span');
    chip.className='all-day-chip';
    chip.innerHTML=`<span>${esc(a.title)}</span><button class="all-day-x" title="Remove" data-id="${a.id}">&times;</button>`;
    if(a.repeat!=='once'){
      const r=document.createElement('small');
      r.className='all-day-repeat';
      r.textContent=a.repeat==='daily'?'daily':a.repeat==='weekdays'?'weekdays':a.repeat==='weekly'?'weekly':'';
      chip.appendChild(r);
    }
    box.append(chip);
  });
  if(allDayAdding){
    const form=document.createElement('form');
    form.className='all-day-form';
    form.innerHTML=`<input id="allDayInput" class="all-day-input" type="text" placeholder="e.g. No school" maxlength="40" autocomplete="off"><select id="allDayRepeat" class="all-day-select"><option value="once">One day</option><option value="daily">Every day</option><option value="weekdays">Every weekday</option><option value="weekly">Weekly</option></select><button type="submit" class="all-day-save" aria-label="Add note">&check;</button><button type="button" class="all-day-cancel" aria-label="Cancel">&times;</button>`;
    box.append(form);
    const inp=form.querySelector('#allDayInput');
    if(inp)setTimeout(()=>inp.focus(),60);
  }else{
    const btn=document.createElement('button');
    btn.className='all-day-add';
    btn.textContent='+ Add note';
    btn.onclick=()=>{allDayAdding=true;renderAllDay()};
    box.append(btn);
  }
}

function addAllDay(){
  const inp=$('#allDayInput'),rep=$('#allDayRepeat');
  const title=inp?inp.value.trim():'';
  if(!title){if(inp)inp.focus();return}
  state.allDay.push({id:uid(),title,date:state.selectedDate,repeat:rep?rep.value:'once',excludedDates:[]});
  allDayAdding=false;
  save();render();
}

function deleteAllDay(id){
  state.allDay=state.allDay.filter(a=>a.id!==id);
  save();render();
}

function renderTodos(){
  const k=state.selectedDate,list=state.todos.filter(t=>t.date===k);
  const pending=list.filter(t=>!todoDone(t)).length;
  $('#todoCount').textContent=list.length?`${pending} left`:'All set';
  const el=$('#todoList');el.innerHTML='';
  if(!list.length){
    el.innerHTML='<li class="todo-empty">Nothing on your plate \u2014 type one above and find it a home.</li>';
  }else list.forEach(t=>{
    const li=document.createElement('li');
    const go=t.scheduled?'':`<button class="todo-go" title="Schedule at ${esc(bestSlot(k,t.mins)?minsLabel(bestSlot(k,t.mins).start):'')}">\u2192</button>`;
    li.className='todo-item'+(t.scheduled?' scheduled':'')+(todoDone(t)?' done':'');
    let small;
    if(t.scheduled){
      const ev=state.events.find(e=>e.id===t.eventId);
      small=ev?`${minsLabel(ev.start)} \u2013 ${minsLabel(ev.end)} \u00b7 done`:'Scheduled';
    }else{
      const s=bestSlot(k,t.mins);
      small=s?`${minsLabel(s.start)} \u2013 ${minsLabel(s.end)}${slotContext(k,s)?` \u00b7 ${esc(slotContext(k,s))}`:''}`:'No open spot today';
    }
    li.dataset.id=t.id;
    li.innerHTML=`<span class="todo-dot ${t.color}"></span><button class="todo-main"><b>${esc(t.title)}</b><small>${esc(small)}</small></button>${go}<button class="todo-x" title="Remove from list"><span>\u00d7</span></button>`;
    el.append(li);
  });
  updateTodoSuggest();
}

function renderTodoMenu(){
  const k=state.selectedDate,list=state.todos.filter(t=>t.date===k);
  const pending=list.filter(t=>!todoDone(t)).length;
  const count=$('#todoMenuCount');if(count)count.textContent=list.length?`${pending} left`:'All set';
  const badge=$('#todoBadge');
  if(badge)badge.hidden=!(pending>0),badge.textContent=pending;
  const el=$('#todoMenuList');if(!el)return;
  el.innerHTML='';
  if(!list.length){
    el.innerHTML='<li class="tm-empty">No to-dos for this day yet.</li>';
    return;
  }
  list.forEach(t=>{
    const li=document.createElement('li');
    li.className='tm-item'+(todoDone(t)?' done':'');
    li.dataset.id=t.id;
    li.innerHTML=`<span class="tm-check" aria-hidden="true"></span><span class="tm-dot ${t.color}"></span><span class="tm-text">${esc(t.title)}</span>`;
    li.onclick=()=>toggleTodoDone(t.id);
    el.append(li);
  });
}

function render(){applyAppearance();renderTimeAxis();renderDays();renderTimeline();renderStats();renderAllDay();renderTodos();renderTodoMenu();if(typeof syncSettingsUI==='function')syncSettingsUI()}

function show(id,trigger){
  returnFocus=trigger||document.activeElement;
  $$('.sheet.active').forEach(s=>{if(s.id!==id){s.classList.remove('active');s.hidden=true}});
  $('#scrim').classList.add('active');
  const s=$('#'+id);s.hidden=false;
  requestAnimationFrame(()=>s.classList.add('active'));
  setTimeout(()=>s.querySelector('input,select,button')?.focus(),80);
}

function close(){
  $('#scrim').classList.remove('active');
  $$('.sheet.active').forEach(s=>{s.classList.remove('active');setTimeout(()=>s.hidden=true,260)});
  returnFocus?.focus?.();
  editDate=null;
}

function color(c){$$('.chip').forEach(b=>b.classList.toggle('active',b.dataset.color===c))}

function setComposerTime(s){$('#startTime').value=minToHM(s.start);$('#endTime').value=minToHM(s.end)}

function updateComposerSlots(prefill=true){
  const c=$('.chip.active')?.dataset.color||'peach';
  const slots=suggestSlots(state.selectedDate,TODO_META[c].mins,3);
  if(prefill&&!composerTouched&&slots[0])setComposerTime(slots[0]);
  $('#composerSlots').innerHTML=slots.map((s,i)=>`<button type="button" class="composer-slot" data-s="${s.start}" data-e="${s.end}"><b>${i===0?'Best fit \u2014 ':''}${minsLabel(s.start)} \u2013 ${minsLabel(s.end)}</b><small>${slotContext(state.selectedDate,s)}${s.partial?' \u00b7 small gap':''}</small></button>`).join('');
}

function openComposer(e=null,dateForEdit=null){
  editDate=dateForEdit;
  composerTouched=false;
  $('#taskForm').reset();$('#formError').textContent='';$('#editId').value='';
  $('#composerTitle').textContent='Plan time';
  $('#saveButton').innerHTML='Add to my day <span>\u2192</span>';
  color('peach');
  if(e){
    $('#editId').value=e.id;
    $('#taskName').value=e.title;
    if(dateForEdit&&e.overrides&&e.overrides[dateForEdit]){
      const o=e.overrides[dateForEdit];
      $('#startTime').value=minToHM(o.start??e.start);
      $('#endTime').value=minToHM(o.end??e.end);
      color(o.color??e.color);
    }else{
      $('#startTime').value=minToHM(e.start);
      $('#endTime').value=minToHM(e.end);
      color(e.color);
    }
    $('#repeatRule').value=e.repeat;
    $('#lockSwitch').checked=!!e.locked;
    $('#composerTitle').textContent='Edit this day';
    $('#saveButton').innerHTML='Save changes <span>\u2192</span>';
  }else{
    $('#lockSwitch').checked=false;
  }
  $('#composerSlots').hidden=!!e;
  if(!e)updateComposerSlots(true);
  show('composer',$('#planButton'));
}

function openDetail(e){
  activeEvent=e;
  $('#detailTitle').textContent=e.title;
  $('#detailTime').textContent=`${minsLabel(e.start)} \u2014 ${minsLabel(e.end)}`;
  $('#detailRepeat').textContent=e.repeat==='once'?'One-time plan':`Repeats ${e.repeat==='weekdays'?'every weekday':e.repeat}`;
  $('#detailColor').className=`detail-color ${e.color}`;
  $('#deleteSeries').hidden=e.repeat==='once';
  const lk=$('#lockOccurrence');
  if(lk){lk.classList.toggle('locked',!!e.locked);lk.innerHTML=`${e.locked?'\u2298 Unlock':'Lock in place'}`}
  const gm=$('#giveMe15Button');
  if(gm){
    gm.disabled=!!e.locked||e.end+15>frameEnd();
    gm.textContent=isCurrentBlock(e)?'+ Add 15 minutes':'↻ Give Me 15';
  }
  show('detailSheet');
}

/* ---- Day templates: save a day, apply it to any day ---- */
let nameSheetMode='save',nameSheetId=null,activeTemplate=null;

function dayTemplateBlocks(k){
  return eventList(k).map(e=>({title:e.title.trim().slice(0,80),start:e.start,end:e.end,color:e.color,locked:!!e.locked}));
}

function templateMins(t){return t.blocks.reduce((n,b)=>n+b.end-b.start,0)}

function templateNameTaken(name,ignoreId){
  const n=name.trim().toLowerCase();
  return (state.templates||[]).some(t=>t.id!==ignoreId&&t.name.trim().toLowerCase()===n);
}

function renderTemplates(){
  if(!Array.isArray(state.templates))state.templates=[];
  const k=state.selectedDate,blocks=dayTemplateBlocks(k);
  const mins=blocks.reduce((n,b)=>n+b.end-b.start,0);
  $('#templatesDayLabel').textContent=fmt(k,true);
  $('#templatesDayCount').textContent=blocks.length
    ? `${blocks.length} block${blocks.length===1?'':'s'} \u00b7 ${durationLabel(mins)} ready to save.`
    : 'This day has no blocks yet \u2014 add one first.';
  const saveBtn=$('#templateSaveDay');
  saveBtn.disabled=!blocks.length;
  saveBtn.textContent=blocks.length?'Save this day as a template \u2192':'Nothing to save yet';
  const list=$('#templateList');
  list.innerHTML='';
  if(!state.templates.length){
    list.innerHTML='<li class="template-empty">No templates yet. Save a day you like, then apply it in one tap.</li>';
    return;
  }
  state.templates.forEach(t=>{
    const li=document.createElement('li');
    li.className='template-row';
    li.innerHTML=`<button type="button" class="template-main" data-apply="${t.id}"><b>${esc(t.name)}</b><small>${t.blocks.length} block${t.blocks.length===1?'':'s'} \u00b7 ${durationLabel(templateMins(t))}</small></button><div class="template-row-actions"><button type="button" class="template-icon" data-rename="${t.id}" aria-label="Rename template" title="Rename">\u270e</button><button type="button" class="template-icon danger" data-delete="${t.id}" aria-label="Delete template" title="Delete">\u00d7</button></div>`;
    list.append(li);
  });
}

function openTemplateName(mode,t){
  nameSheetMode=mode;nameSheetId=t?t.id:null;
  const form=$('#templateNameForm');if(form)form.reset();
  $('#templateNameError').textContent='';
  $('#templateNameEyebrow').textContent=mode==='rename'?'MAKE IT EASY TO FIND':'SAVE THE SHAPE OF A DAY';
  $('#templateNameTitle').textContent=mode==='rename'?'Rename template':'Name this template';
  $('#templateNameSave').innerHTML=(mode==='rename'?'Save name':'Save template')+' <span>\u2192</span>';
  if(t)$('#templateNameInput').value=t.name;
  show('templateNameSheet',$('#templatesButton'));
}

function addTemplateToDay(t,k,merge){
  const seen=new Set(eventList(k).map(e=>`${e.title.trim().toLowerCase()}|${e.start}|${e.end}`));
  let added=0,skipped=0;
  for(const b of t.blocks){
    const key=`${b.title.trim().toLowerCase()}|${b.start}|${b.end}`;
    if(merge&&seen.has(key)){skipped++;continue}
    seen.add(key);
    state.events.push({id:uid(),title:b.title,date:k,start:b.start,end:b.end,color:b.color,repeat:'once',excludedDates:[],overrides:{},locked:!!b.locked});
    added++;
  }
  return{added,skipped};
}

function clearDayBlocks(k){
  const ids=new Set(eventList(k).map(e=>e.id));
  let repeating=0;
  state.events=state.events.filter(e=>{
    if(!ids.has(e.id))return true;
    if(e.repeat==='once')return false;
    if(!e.excludedDates)e.excludedDates=[];
    if(!e.excludedDates.includes(k))e.excludedDates.push(k);
    repeating++;
    return true;
  });
  return repeating;
}

function applyTemplate(t,mode){
  const k=state.selectedDate;
  let seriesNote='';
  if(mode==='replace'){
    const repeating=clearDayBlocks(k);
    if(repeating)seriesNote=` (${repeating} repeating block${repeating===1?'':'s'} skipped just for this day)`;
  }
  const{added,skipped}=addTemplateToDay(t,k,mode==='merge');
  save();render();close();
  if(mode==='replace'){
    toast(`Replaced this day with \u201c${t.name}\u201d \u2014 ${added} block${added===1?'':'s'}${seriesNote}.`);
  }else if(added){
    toast(`Added ${added} block${added===1?'':'s'} from \u201c${t.name}\u201d${skipped?` \u2014 ${skipped} already there`:''}.`);
  }else{
    toast(`Nothing new \u2014 all ${t.blocks.length} block${t.blocks.length===1?'':'s'} from \u201c${t.name}\u201d are already here.`);
  }
  console.log(mode==='replace'?'Replaced this day from a template.':'Merged a template into this day.');
}

function startTemplate(t){
  if(!t)return;
  const k=state.selectedDate;
  if(!eventList(k).length){
    const{added}=addTemplateToDay(t,k,false);
    save();render();close();
    toast(`Added ${added} block${added===1?'':'s'} from \u201c${t.name}\u201d.`);
    return;
  }
  activeTemplate=t;
  $('#templateApplyTitle').textContent=t.name;
  const existing=eventList(k).length;
  $('#templateApplyCopy').textContent=`\u201c${t.name}\u201d has ${t.blocks.length} block${t.blocks.length===1?'':'s'}. ${fmt(k,true)} already has ${existing}. Add the template alongside what is planned, or replace the day?`;
  show('templateApplySheet',$('#templatesButton'));
}

function openTemplates(trigger){
  renderTemplates();
  show('templatesSheet',trigger||$('#templatesButton'));
}

$('#templatesButton').onclick=()=>openTemplates($('#templatesButton'));
$('#settingsTemplates').onclick=()=>openTemplates($('#settingsTemplates'));
$('#templateSaveDay').onclick=()=>openTemplateName('save');
$('#templateMerge').onclick=()=>{if(activeTemplate)applyTemplate(activeTemplate,'merge')};
$('#templateReplace').onclick=()=>{if(activeTemplate)applyTemplate(activeTemplate,'replace')};
$('#templateApplyCancel').onclick=close;
$('#templateNameForm').onsubmit=e=>{
  e.preventDefault();
  const input=$('#templateNameInput'),err=$('#templateNameError');
  const name=input.value.trim().replace(/\s+/g,' ').slice(0,40);
  if(!name){err.textContent='Give your template a name first.';input.focus();return}
  if(templateNameTaken(name,nameSheetMode==='rename'?nameSheetId:null)){
    err.textContent=`You already have a template called \u201c${name}\u201d.`;
    input.focus();return;
  }
  if(nameSheetMode==='rename'){
    const t=(state.templates||[]).find(x=>x.id===nameSheetId);
    if(!t){close();return}
    t.name=name;
    save();openTemplates($('#templatesButton'));
    toast(`Renamed to \u201c${name}\u201d.`);
    return;
  }
  const blocks=dayTemplateBlocks(state.selectedDate);
  if(!blocks.length){err.textContent='This day has no blocks to save yet.';return}
  state.templates.unshift({id:uid(),name,blocks,createdAt:new Date().toISOString()});
  save();openTemplates($('#templatesButton'));
  toast(`Saved \u201c${name}\u201d \u2014 ${blocks.length} block${blocks.length===1?'':'s'}.`);
};
$('#templateList').onclick=e=>{
  const btn=e.target.closest('[data-apply],[data-rename],[data-delete]');
  if(!btn)return;
  const id=btn.dataset.apply||btn.dataset.rename||btn.dataset.delete;
  const t=(state.templates||[]).find(x=>x.id===id);
  if(!t)return;
  if(btn.hasAttribute('data-apply')){startTemplate(t);return}
  if(btn.hasAttribute('data-rename')){openTemplateName('rename',t);return}
  if(confirm(`Delete \u201c${t.name}\u201d? Your days keep their blocks \u2014 only the template goes.`)){
    state.templates=state.templates.filter(x=>x.id!==t.id);
    save();renderTemplates();
    toast(`Deleted \u201c${t.name}\u201d.`);
  }
};

function demo(){
  if(state.events.length&&!confirm('Replace your current schedule with the demo?'))return;
  const d=todayKey();
  state.events=[
    {id:uid(),title:'Math homework',date:d,start:960,end:1020,color:'peach',repeat:'once',excludedDates:[],overrides:{}},
    {id:uid(),title:'PSAT prep',date:d,start:1035,end:1095,color:'lilac',repeat:'weekdays',excludedDates:[],overrides:{}},
    {id:uid(),title:'Dinner + reset',date:d,start:1110,end:1140,color:'aqua',repeat:'daily',excludedDates:[],overrides:{}}
  ];
  state.todos=[
    {id:uid(),title:'Finish English essay',date:d,color:'peach',mins:60},
    {id:uid(),title:'Call Nana',date:d,color:'aqua',mins:30}
  ];
  state.allDay=[
    {id:uid(),title:'Early release \u2014 no school',date:d,repeat:'weekdays',excludedDates:[]},
    {id:uid(),title:'Nana\u2019s birthday',date:d,repeat:'once',excludedDates:[]}
  ];
  state.selectedDate=d;save();render();close();console.log('Demo schedule loaded.');
}

function exportData(){
  const a=document.createElement('a');
  const b=new Blob([JSON.stringify({version:2,exportedAt:new Date().toISOString(),events:state.events,todos:state.todos,allDay:state.allDay||[],templates:state.templates||[],selectedDate:state.selectedDate,settings:state.settings},null,2)],{type:'application/json'});
  a.href=URL.createObjectURL(b);a.download=`tempo-schedule-${todayKey()}.json`;a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);console.log('Schedule exported.');
}

async function importData(f){
  try{
    const d=JSON.parse(await f.text());
    if(!d||!Array.isArray(d.events)||d.events.some(e=>!validEvent(e)))throw 0;
    const s=d.settings||{};
    state={
      events:d.events.map(e=>({...e,excludedDates:Array.isArray(e.excludedDates)?e.excludedDates:[],overrides:e.overrides||{}})),
      todos:Array.isArray(d.todos)?d.todos.filter(validTodo):[],
      allDay:Array.isArray(d.allDay)?d.allDay.map(a=>({...a,excludedDates:Array.isArray(a.excludedDates)?a.excludedDates:[]})).filter(validAllDay):[],
      templates:Array.isArray(d.templates)?d.templates.filter(validTemplate):[],
      selectedDate:/^\d{4}-\d{2}-\d{2}$/.test(d.selectedDate||'')?d.selectedDate:todayKey(),
      settings:{
        breakLength:Number.isInteger(s.breakLength)&&s.breakLength>=0?s.breakLength:DEF_BREAK,
        frameStart:Number.isInteger(s.frameStart)&&s.frameStart>=0&&s.frameStart<1440?s.frameStart:DEF_START,
        frameEnd:Number.isInteger(s.frameEnd)&&s.frameEnd>s.frameStart&&s.frameEnd<=1440?s.frameEnd:DEF_END,
        theme:typeof s.theme==='string'?s.theme:DEFAULT_THEME,
        categories:normCategories(s.categories)
      }
    };
    save();render();close();console.log(`Imported ${state.events.length} blocks.`);
  }catch{console.log("That isn't a valid Tempo backup.");}finally{$('#importFile').value=''}
}

function renderTimeAxis(){
  const START=frameStart(),END=frameEnd();
  const tl=$('#timeLabels'),hl=$('#hourLines');
  tl.innerHTML='';hl.innerHTML='';
  for(let h=START;h<=END;h+=60){
    const top=timeAxisPercent(h,START,END);
    tl.insertAdjacentHTML('beforeend',`<span style="top:${top}%">${minsLabel(h).replace(':00','')}</span>`);
    hl.insertAdjacentHTML('beforeend',`<i style="top:${top}%"></i>`);
  }
}
$('#planButton').onclick=()=>openComposer();
$('#planButtonAside').onclick=()=>openComposer();
$('.inline-add').onclick=()=>openComposer();
$('#previousDay').onclick=()=>{state.selectedDate=dateKey(new Date(parseDate(state.selectedDate)-DAY));save();render()};
$('#nextDay').onclick=()=>{state.selectedDate=dateKey(new Date(parseDate(state.selectedDate).getTime()+DAY));save();render()};
$('#todayButton').onclick=()=>{state.selectedDate=todayKey();save();render()};
$('#days').onclick=e=>{const b=e.target.closest('[data-date]');if(b){state.selectedDate=b.dataset.date;save();render()}};
$('#colors').onclick=e=>{const b=e.target.closest('[data-color]');if(b){color(b.dataset.color);if(!$('#editId').value)updateComposerSlots(true)}};
$('#startTime').addEventListener('input',()=>composerTouched=true);
$('#endTime').addEventListener('input',()=>composerTouched=true);
$('#composerSlots').onclick=e=>{
  const b=e.target.closest('.composer-slot');if(!b)return;
  setComposerTime({start:+b.dataset.s,end:+b.dataset.e});
  composerTouched=true;
  $$('#composerSlots .composer-slot').forEach(x=>x.classList.toggle('active',x===b));
};

function updateTodoSuggest(){
  const v=$('#todoInput').value.trim(),box=$('#todoSuggest');
  if(!v){box.hidden=true;return}
  box.hidden=false;
  const slots=suggestSlots(state.selectedDate,TODO_META[activeType].mins,3),fit=$('#todoFitText');
  if(!slots.length){
    fit.innerHTML='<b>No open spot</b> on this day\u2019s schedule \u2014 free something up first.';
    $('#todoSlots').innerHTML='';return;
  }
  const b=slots[0];
  fit.innerHTML=`Best fit \u2014 <b>${minsLabel(b.start)} \u2013 ${minsLabel(b.end)}</b>${b.partial?' <em>(small gap)</em>':''}${` \u00b7 ${esc(slotContext(state.selectedDate,b))}`}`;
  $('#todoSlots').innerHTML=slots.map((s,i)=>`<button type="button" class="t-slot" data-s="${s.start}" data-e="${s.end}" title="Schedule ${esc(catName(activeType))} here">${i===0?'Schedule ':'or '}<b>${minsLabel(s.start)}</b></button>`).join('');
}

function addTodo(fromSchedule=false){
  const v=$('#todoInput').value.trim();if(!v){$('#todoInput').focus();return}
  const t={id:uid(),title:v,color:activeType,mins:TODO_META[activeType].mins,date:state.selectedDate};
  state.todos.push(t);
  $('#todoInput').value='';
  if(fromSchedule){const slot=bestSlot(t.date,t.mins);if(slot)return scheduleTodo(t,slot)}
  save();render();
  console.log('Added to your to-do list \u2014 I\u2019ll find it a spot.');
}
$('#todoForm').onsubmit=e=>{e.preventDefault();addTodo(false)};
$('#todoTypes').onclick=e=>{
  const b=e.target.closest('.tchip');if(!b)return;
  activeType=b.dataset.color;
  $('#todoForm').dataset.type=activeType;
  $$('#todoTypes .tchip').forEach(c=>c.classList.toggle('active',c===b));
  updateTodoSuggest();
};
$('#allDayBanner').onclick=e=>{
  const x=e.target.closest('.all-day-cancel');
  if(x){allDayAdding=false;renderAllDay();return}
  const del=e.target.closest('.all-day-x');
  if(del){deleteAllDay(del.dataset.id);return}
};
$('#allDayBanner').onsubmit=e=>{
  e.preventDefault();addAllDay();
};
$('#todoInput').addEventListener('input',updateTodoSuggest);
$('#todoSlots').onclick=e=>{
  const b=e.target.closest('.t-slot');if(!b)return;
  const t={id:uid(),title:$('#todoInput').value.trim(),color:activeType,mins:TODO_META[activeType].mins,date:state.selectedDate};
  if(!t.title){$('#todoInput').focus();return}
  state.todos.push(t);$('#todoInput').value='';
  scheduleTodo(t,{start:+b.dataset.s,end:+b.dataset.e});
};
$('#todoList').onclick=e=>{
  const li=e.target.closest('.todo-item');if(!li)return;
  const t=state.todos.find(x=>x.id===li.dataset.id);if(!t)return;
  if(e.target.closest('.todo-x')){
    if(t.scheduled&&t.eventId)state.events=state.events.filter(x=>x.id!==t.eventId);
    state.todos=state.todos.filter(x=>x.id!==t.id);
    save();render();return;
  }
  if(e.target.closest('.todo-main')){
    if(t.scheduled)toggleTodoDone(t.id);
    else scheduleTodo(t);
    return;
  }
  if(e.target.closest('.todo-go'))scheduleTodo(t);
};
$('#todoForm').dataset.type=activeType;

$('#taskForm').onsubmit=e=>{
  e.preventDefault();
  const title=$('#taskName').value.trim(),start=hmToMin($('#startTime').value),end=hmToMin($('#endTime').value),err=$('#formError');
  if(!title){err.textContent='Add a task name first.';$('#taskName').focus();return}
  if(!Number.isInteger(start)||!Number.isInteger(end)||end<=start){err.textContent='Your end time needs to be after the start time.';(Number.isInteger(start)?$('#endTime'):$('#startTime')).focus();return}
  const id=$('#editId').value,old=state.events.find(e=>e.id===id);
  const locked=$('#lockSwitch').checked;
  if(old&&editDate&&old.repeat!=='once'){
    if(!old.overrides)old.overrides={};
    old.overrides[editDate]={title,start,end,color:$('.chip.active').dataset.color};
    old.locked=locked;
  }else if(old){
    Object.assign(old,{title,start,end,color:$('.chip.active').dataset.color,repeat:$('#repeatRule').value,locked});
  }else{
    state.events.push({id:uid(),title,date:state.selectedDate,start,end,color:$('.chip.active').dataset.color,repeat:$('#repeatRule').value,excludedDates:[],overrides:{},locked});
  }
  save();render();close();console.log(id?'Plan updated.':'Added to your day.');
};

$('#editOccurrence').onclick=()=>{close();setTimeout(()=>openComposer(activeEvent,activeEvent?.occurrenceDate),280)};

$('#lockOccurrence').onclick=()=>{
  if(!activeEvent)return;
  const src=state.events.find(e=>e.id===activeEvent.id);
  if(!src)return;
  const next=!src.locked;
  src.locked=next;
  save();render();
  openDetail({...activeEvent,locked:next});
};

$('#giveMe15Button').onclick=()=>{
  if(!activeEvent)return;
  if(giveMe15(activeEvent))close();
};

$('#deleteOccurrence').onclick=()=>{
  if(!activeEvent)return;
  const src=state.events.find(e=>e.id===activeEvent.id);
  if(!src){releaseTodoForEvent(activeEvent.id);state.events=state.events.filter(e=>e.id!==activeEvent.id);save();render();close();return}
  if(src.repeat==='once'){
    state.events=state.events.filter(e=>e.id!==src.id);
    releaseTodoForEvent(src.id);
  }else{
    if(!src.excludedDates)src.excludedDates=[];
    if(!src.excludedDates.includes(activeEvent.occurrenceDate)){
      src.excludedDates.push(activeEvent.occurrenceDate);
    }
  }
  save();render();close();
};

$('#deleteSeries').onclick=()=>{
  if(activeEvent&&confirm('Delete this entire repeating series?')){
    state.events=state.events.filter(e=>e.id!==activeEvent.id);
    releaseTodoForEvent(activeEvent.id);
    save();render();close();
  }
};

$$('.close').forEach(b=>b.onclick=close);
$('#scrim').onclick=close;
$('#breaksButton').onclick=()=>applyBreaks();
$('#settingsButton').onclick=()=>show('settings',$('#settingsButton'));

function applyAppearance(){
  const el=document.documentElement;
  const theme=themeById(state.settings.theme);
  el.dataset.theme=theme.id;
  CATEGORY_KEYS.forEach(k=>{
    const c=state.settings.categories[k]||{};
    if(c.color)el.style.setProperty(catVar(k),c.color);
    else el.style.removeProperty(catVar(k));
  });
  const meta=document.querySelector('meta[name="theme-color"]');
  if(meta)meta.setAttribute('content',theme.shell);
  applyCategoryLabels();
}
function applyCategoryLabels(){
  CATEGORY_KEYS.forEach(k=>{
    const name=catName(k);
    ['#colors','#todoTypes'].forEach(scope=>{
      document.querySelectorAll(scope+' [data-color="'+k+'"] .cat-label').forEach(n=>{n.textContent=name});
    });
  });
}
function renderThemeSheet(){
  const grid=$('#themeGrid');
  if(grid){
    const active=themeById(state.settings.theme).id;
    grid.innerHTML=THEMES.map(t=>`<button type="button" class="theme-option${t.id===active?' active':''}" data-theme="${t.id}" aria-pressed="${t.id===active}"><span class="theme-preview" style="background:${t.shell}"><i style="background:${t.accent}"></i></span><span>${t.name}<small>${t.tag}</small></span></button>`).join('');
  }
  renderCatEditors();
}
function renderCatEditors(){
  const list=$('#catList');if(!list)return;
  list.innerHTML=CATEGORY_KEYS.map(k=>{
    const cur=state.settings.categories[k]||{name:TODO_META[k].label,color:''};
    const custom=(cur.color||'').toLowerCase();
    const inPalette=!!custom&&CAT_COLORS.some(c=>c.toLowerCase()===custom);
    const swatches=CAT_COLORS.map(c=>`<button type="button" class="cat-swatch${custom===c.toLowerCase()?' selected':''}" data-color="${c}" style="background:${c}" aria-label="Use ${c}"></button>`).join('');
    const customSel=!!custom&&!inPalette;
    return `<div class="cat-editor" data-key="${k}"><div class="cat-editor-head"><span class="cat-editor-dot" style="background:var(${catVar(k)})"></span><input class="cat-name" type="text" maxlength="24" value="${esc(cur.name).replace(/"/g,'&quot;')}" aria-label="Rename category"></div><div class="cat-swatches"><button type="button" class="cat-swatch is-default${custom?'':' selected'}" data-color="" title="Theme default" aria-label="Use theme default"></button>${swatches}<label class="cat-swatch cat-custom${customSel?' selected has-color':''}"${customSel?` style="background:${custom}"`:''} title="Custom color">+<input type="color" value="${/^#[0-9a-fA-F]{6}$/.test(cur.color)?cur.color:'#ffb292'}" aria-label="Custom color"></label></div></div>`;
  }).join('');
}
function updateCatSelection(editor,k,color){
  const custom=(color||'').toLowerCase();
  editor.querySelectorAll('.cat-swatch').forEach(s=>{
    if(s.classList.contains('cat-custom'))return;
    const c=s.dataset.color.toLowerCase();
    s.classList.toggle('selected',custom?c===custom:c==='');
  });
  const customSw=editor.querySelector('.cat-swatch.cat-custom');
  if(customSw){
    const inPalette=!!custom&&CAT_COLORS.some(c=>c.toLowerCase()===custom);
    const isCustom=!!custom&&!inPalette;
    customSw.classList.toggle('selected',isCustom);
    customSw.classList.toggle('has-color',isCustom);
    customSw.style.background=isCustom?color:'';
  }
}
(function themeSheetInit(){
  const grid=$('#themeGrid'),list=$('#catList');
  if(grid)grid.onclick=e=>{const b=e.target.closest('[data-theme]');if(!b)return;state.settings.theme=b.dataset.theme;save();applyAppearance();renderThemeSheet();};
  if(list){
    list.onclick=e=>{const sw=e.target.closest('.cat-swatch');if(!sw||sw.classList.contains('cat-custom'))return;const ed=sw.closest('.cat-editor');if(!ed)return;const k=ed.dataset.key;const v=sw.dataset.color||'';state.settings.categories[k].color=v;applyAppearance();updateCatSelection(ed,k,v);save();};
    list.oninput=e=>{const ed=e.target.closest('.cat-editor');if(!ed||!e.target.classList.contains('cat-name'))return;const k=ed.dataset.key;state.settings.categories[k].name=e.target.value.trim().slice(0,24)||TODO_META[k].label;applyCategoryLabels();};
    list.onchange=e=>{const ed=e.target.closest('.cat-editor');if(!ed)return;const k=ed.dataset.key;if(e.target.type==='color'){const v=e.target.value;state.settings.categories[k].color=v;applyAppearance();updateCatSelection(ed,k,v);save();}else if(e.target.classList.contains('cat-name')){save();}};
  }
  const btn=$('#themeButton');
  if(btn)btn.onclick=()=>{renderThemeSheet();show('themeSheet',btn)};
})();
function syncSettingsUI(){
  const fs=$('#frameStartTime'),fe=$('#frameEndTime'),bs=$('#breakSelect');
  if(fs)fs.value=minToHM(state.settings.frameStart);
  if(fe)fe.value=minToHM(state.settings.frameEnd);
  if(bs)bs.value=String(state.settings.breakLength);
}
function updateFrame(){
  const k=state.selectedDate,fs=hmToMin($('#frameStartTime').value),fe=hmToMin($('#frameEndTime').value);
  if(!Number.isInteger(fs)||!Number.isInteger(fe)||fe<=fs){console.log('End time needs to be after the start time.');return}
  state.settings.frameStart=clamp(fs,0,1439);
  state.settings.frameEnd=clamp(fe,1,1440);
  if(state.settings.frameEnd<=state.settings.frameStart)state.settings.frameEnd=state.settings.frameStart+30;
  save();render();
}
$('#frameStartTime').onchange=updateFrame;
$('#frameEndTime').onchange=updateFrame;
$('#breakSelect').onchange=()=>{
  state.settings.breakLength=Number($('#breakSelect').value)||0;
  save();
};
syncSettingsUI();
(function todoMenuInit(){
  const btn=$('#todoMenuButton'),menu=$('#todoMenu');
  if(!btn||!menu)return;
  const setOpen=open=>{
    menu.hidden=!open;
    btn.setAttribute('aria-expanded',open?'true':'false');
    if(open)renderTodoMenu();
  };
  const isOpen=()=>!menu.hidden;
  btn.onclick=e=>{e.stopPropagation();setOpen(!isOpen())};
  menu.onclick=e=>e.stopPropagation();
  document.addEventListener('click',e=>{if(!e.target.closest('#todoMenuButton')&&!e.target.closest('#todoMenu'))setOpen(false)});
  document.addEventListener('keydown',e=>{if(e.key==='Escape')setOpen(false)});
  setOpen(false);
})();
$('#syncCard').onclick=e=>{if(e.target.tagName!=='BUTTON')show('syncSheet',$('#syncCard'))};
$('#syncButton').onclick=()=>show('syncSheet',$('#syncButton'));
$('#resourcesButton').onclick=()=>show('resourcesSheet',$('#resourcesButton'));

const QUOTES=[
  {q:'Believe you can and you\u2019re halfway there.',a:'Theodore Roosevelt'},
  {q:'It always seems impossible until it\u2019s done.',a:'Nelson Mandela'},
  {q:'The secret of getting ahead is getting started.',a:'Mark Twain'},
  {q:'Do what you can, with what you have, where you are.',a:'Theodore Roosevelt'},
  {q:'Small steps every day add up to big results.',a:''},
  {q:'You don\u2019t have to be great to start, but you have to start to be great.',a:'Zig Ziglar'},
  {q:'The only way to do great work is to love what you do.',a:'Steve Jobs'},
  {q:'Don\u2019t watch the clock; do what it does. Keep going.',a:'Sam Levenson'},
  {q:'A year from now you may wish you had started today.',a:'Karen Lamb'},
  {q:'Success is the sum of small efforts, repeated day in and day out.',a:'Robert Collier'},
  {q:'You are braver than you believe, stronger than you seem, and smarter than you think.',a:'A. A. Milne'},
  {q:'The best time to plant a tree was 20 years ago. The second best time is now.',a:'Chinese proverb'},
  {q:'Fall seven times, stand up eight.',a:'Japanese proverb'},
  {q:'Great things are done by a series of small things brought together.',a:'Vincent van Gogh'},
  {q:'Done is better than perfect.',a:''},
  {q:'One day or day one. You decide.',a:''},
  {q:'Hard things take time to do wrong. Easy things are fast to do right.',a:''},
  {q:'Energy and persistence conquer all things.',a:'Benjamin Franklin'},
  {q:'Discipline is choosing between what you want now and what you want most.',a:'Abraham Lincoln'},
  {q:'Push yourself, because no one else is going to do it for you.',a:''},
  {q:'The expert in anything was once a beginner.',a:'Helen Hayes'},
  {q:'You do not have to be perfect. You just have to start.',a:''},
  {q:'Little by little, one travels far.',a:'J. R. R. Tolkien'},
  {q:'Well begun is half done.',a:'Aristotle'},
  {q:'The greatest glory in living lies not in never falling, but in rising every time we fall.',a:'Nelson Mandela'},
  {q:'What you get by achieving your goals is not as important as what you become by achieving your goals.',a:'Zig Ziglar'},
  {q:'Nothing can be done without hope and confidence.',a:'Helen Keller'},
  {q:'Start where you are. Use what you have. Do what you can.',a:'Arthur Ashe'},
  {q:'Action is the foundational key to all success.',a:'Pablo Picasso'},
  {q:'The future belongs to those who believe in the beauty of their dreams.',a:'Eleanor Roosevelt'},
  {q:'Do something today that your future self will thank you for.',a:''},
  {q:'Motivation gets you going, but discipline keeps you growing.',a:'John C. Maxwell'},
  {q:'It\u2019s not about having time. It\u2019s about making time.',a:''},
  {q:'The harder you work for something, the greater you\u2019ll feel when you achieve it.',a:''},
  {q:'Amateurs sit and wait for inspiration. The rest of us just get up and go to work.',a:'Stephen King'},
  {q:'Fortune favors the bold.',a:''},
  {q:'Little progress each day adds up to big results.',a:''},
  {q:'You can\u2019t go back and change the beginning, but you can start where you are and change the ending.',a:'C. S. Lewis'},
  {q:'Never let the fear of striking out keep you from playing the game.',a:'Babe Ruth'},
  {q:'Make each day your masterpiece.',a:'John Wooden'},
  {q:'Wherever you go, go with all your heart.',a:'Confucius'},
  {q:'Doubt kills more dreams than failure ever will.',a:'Suzy Kassem'},
  {q:'If you get tired, learn to rest, not to quit.',a:'Banksy'},
  {q:'Big things come to those who keep their heads down and work.',a:''},
  {q:'One hour of focused work beats eight hours of distraction.',a:''},
  {q:'Success doesn\u2019t come from what you do occasionally, but what you do consistently.',a:'Marie Forleo'},
  {q:'Your future is created by what you do today, not tomorrow.',a:'Robert Kiyosaki'},
  {q:'The journey of a thousand miles begins with a single step.',a:'Lao Tzu'},
  {q:'You have within you right now, everything you need to deal with whatever the world can throw at you.',a:'Brian Tracy'},
  {q:'Genius is 1% inspiration and 99% perspiration.',a:'Thomas Edison'}
];
let lastQuote=-1;
$('#littlePushButton').onclick=()=>{
  const n=QUOTES.length;
  let i=Math.floor(Math.random()*n);
  if(n>1&&i===lastQuote)i=(i+1)%n;
  lastQuote=i;
  const item=QUOTES[i];
  $('#quoteText').textContent=item.q;
  $('#quoteSource').textContent=item.a;
  $('#quoteSource').hidden=!item.a;
  show('quotesSheet',$('#littlePushButton'));
};
$('#syncMessage').textContent='Offline mode \u2014 Tempo is saved in this browser on this device. Add Firebase configuration to enable cross-device sync.';
$('#exportButton').onclick=exportData;
$('#settingsExport').onclick=exportData;
const pick=()=>$('#importFile').click();
$('#importButton').onclick=pick;
$('#settingsImport').onclick=pick;
$('#importFile').onchange=e=>e.target.files[0]&&importData(e.target.files[0]);
$('#demoButton').onclick=demo;
$('#clearButton').onclick=()=>{
  if(confirm('Clear every Tempo task from this device? This cannot be undone.')){
    state={events:[],todos:[],allDay:[],templates:state.templates||[],selectedDate:todayKey(),settings:state.settings};save();render();close();console.log('Schedule cleared.');
  }
};
document.addEventListener('keydown',e=>{if(e.key==='Escape')close()});

window.TempoApp={timeAxisPercent:timeAxisPercent,validEvent:validEvent,validTodo:validTodo,validAllDay:validAllDay,validTemplate:validTemplate,show:show,getState:()=>state,setEvents:function(events){state.events=events},setTodos:function(todos){state.todos=todos},setAllDay:function(allDay){state.allDay=allDay},setTemplates:function(templates){state.templates=templates},renderTemplates:renderTemplates,setSelectedDate:function(d){state.selectedDate=d},setSettings:function(settings){const r=settings||{},s=state.settings||{};state.settings={breakLength:Number.isInteger(r.breakLength)&&r.breakLength>=0?r.breakLength:s.breakLength??DEF_BREAK,frameStart:Number.isInteger(r.frameStart)&&r.frameStart>=0&&r.frameStart<1440?r.frameStart:s.frameStart??DEF_START,frameEnd:Number.isInteger(r.frameEnd)&&r.frameEnd>r.frameStart&&r.frameEnd<=1440?r.frameEnd:s.frameEnd??DEF_END,theme:typeof r.theme==='string'?r.theme:(s.theme||DEFAULT_THEME),categories:r.categories?normCategories(r.categories):(s.categories||defaultCategories())}},save:function(toCloud){save(toCloud)},render:render,giveMe15:giveMe15,toast:toast,close:close,todayKey:todayKey,scheduleTodo:scheduleTodo,renderTodos:renderTodos,refreshGreeting:renderDateLabel};

if(window.TempoFirebase){
  window.TempoFirebase.init();
  $('#googleButton').onclick=()=>window.TempoFirebase.signIn();
  $('#signOutButton').onclick=()=>window.TempoFirebase.signOut();
  var syncMsg=$('#syncMessage');
  if(syncMsg)syncMsg.textContent='Offline mode \u2014 Tempo is saved in this browser on this device. Sign in with Google to sync across devices.';
}
if(window.TempoNotifications)window.TempoNotifications.init();
if(window.TempoCalendar)window.TempoCalendar.init();

(function shuffleGreeting(){
  const [a,b]=GREETINGS[Math.floor(Math.random()*GREETINGS.length)];
  $('#greeting').innerHTML=`${a}<br><em>${b}</em>`;
})();
render();
startNowTicker();
if('serviceWorker'in navigator)addEventListener('load',()=>navigator.serviceWorker.register(window.TEMPO_FIREBASE_CONFIG?'./firebase-messaging-sw.js':'./service-worker.js').catch(()=>{}));
})();
