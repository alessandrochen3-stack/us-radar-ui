'use strict';

function cumulative(bars, opens, closes, rth) {
  let wealth = 1;
  let previous = 0;
  return bars.map(({slot,session_date},i) => {
    const price = closes[i];
    if (!Number.isFinite(price) || !(price > 0) || !Number.isFinite(closes[0]) || !(closes[0] > 0)) return null;
    if (!i) return 0;
    if (!rth) return price/closes[0]-1;
    const opening = slot === 0;
    if (!opening && bars[previous].session_date !== session_date) return null;
    const base = opening ? opens[i] : closes[previous];
    if (!Number.isFinite(base) || !(base > 0)) return null;
    wealth *= price/base;
    previous = i;
    return wealth-1;
  });
}

function normalized(value,market,row,mode,horizon=1) {
  if (!Number.isFinite(value)) return null;
  if (mode === 'β+Vol') {
    if (!Number.isFinite(market) || !Number.isFinite(row.beta_qqq)) return null;
    value -= row.beta_qqq*market;
  }
  if (mode === 'Vol' || mode === 'β+Vol') {
    if (!(row.sigma_1d > 0)) return null;
    value /= row.sigma_1d/Math.sqrt(6)*horizon;
  }
  return Number.isFinite(value)?value:null;
}

function viewport(feed,start,end,rth,mode) {
  const bars = feed.bars.slice(start,end+1), candles = feed.qqq_ohlc.slice(start,end+1);
  const markets = new Map();
  const horizon=Math.sqrt(Math.max(1,end-start));
  const lines = Object.entries(feed.symbols).map(([name,row])=>{
    const close=row.close.slice(start,end+1);
    const first=close.findIndex(value=>value>0);
    if(first<0)return {name,row,points:close.map(()=>null)};
    const times=bars.slice(first);
    const returns=cumulative(times,row.open.slice(start+first,end+1),close.slice(first),rth);
    if(mode==='β+Vol'&&!markets.has(first)){
      const quotes=candles.slice(first);
      markets.set(first,cumulative(times,quotes.map(c=>c?.[0]),quotes.map(c=>c?.[3]),rth));
    }
    const market=markets.get(first);
    return {name,row,points:Array(first).fill(null).concat(
      returns.map((v,j)=>{
        const date=times[j].session_date;
        const factors=date<row.hotFirst
          ? row.factorHistory.findLast(entry=>entry.date<=date)??{} : row;
        return normalized(v,market?.[j],factors,mode,horizon);
      }))};
  });
  return {bars,candles,lines};
}

const propPresets={'3D':3,'5D':5,'10D':10,'15D':15};
const propMaxSessions=45;
const propRangeLimit='Select '+propMaxSessions+' sessions or fewer.';
const propTime=new Intl.DateTimeFormat('en-GB',{
  timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
});

function hotPreset(feed,label='5D'){
  const end=feed.bars.length-1;
  const sessions=new Set();
  let start=end;
  for(;start>=0;start--){
    sessions.add(feed.bars[start].session_date);
    if(sessions.size>propPresets[label])break;
  }
  return {feed,start:start+1,end};
}

function hotForStitch(hot){
  const dates=hot.bars.map(bar=>bar.session_date);
  const ts=hot.bars.map(bar=>Date.parse(bar.ts)/1000);
  const qqq=Object.fromEntries([...'ohlc'].map((key,i)=>[key,hot.qqq_ohlc.map(c=>c?.[i])]));
  const series=Object.entries(hot.symbols).map(([name,row])=>({...row,name}));
  return {feed:{ts,dates,qqq},series};
}

function adaptPropArchive(hot,{feed,series}){
  const live=new Map(hot.bars.map(bar=>[Date.parse(bar.ts)/1000,bar]));
  const bars=feed.ts.map((ts,i)=>{
    if(live.has(ts))return live.get(ts);
    const session_date=feed.dates[i], time=propTime.format(ts*1000);
    const [hour,minute]=time.split(':').map(Number);
    return {ts:session_date+' '+time,session_date,slot:Math.floor((hour*60+minute-570)/65)};
  });
  const {o,h,l,c}=feed.qqq;
  const rows=new Map(series.map(row=>[row.name,row]));
  const symbols=Object.fromEntries(Object.entries(hot.symbols).map(([name,row])=>[
    name, rows.get(name)??{...row,hotFirst:hot.bars[0].session_date,factorHistory:[],
      open:bars.map(()=>null),close:bars.map(()=>null)}
  ]));
  return {bars,qqq_ohlc:bars.map((_,i)=>[o[i],h[i],l[i],c[i]]),symbols};
}

function knownPropSessions(hot,index,{from,to}){
  const dates=hot.bars.map(bar=>bar.session_date);
  const sessions=new Set(dates.filter(date=>date>=from&&date<=to)).size;
  // Count complete archive shards before the hot feed. Partial shards are checked after stitching.
  return sessions+Object.values(index?.archive_meta??{}).reduce((count,month)=>
    month.first_date>=from&&month.last_date<=to&&month.last_date<dates[0]
      ? count+month.sessions : count,0);
}

async function loadPropRange(hot,window,daily,index){
  if(knownPropSessions(hot,index,window)>propMaxSessions)throw Error(propRangeLimit);
  const {from,to}=window;
  let feed=hot;
  if(from<hot.bars[0].session_date){
    if(!index)throw Error('65m archive unavailable');
    const result=await daily.load65Range(hotForStitch(hot),Object.keys(hot.symbols),index,window);
    if(new Set(result.feed.dates).size>propMaxSessions)throw Error(propRangeLimit);
    feed=adaptPropArchive(hot,result);
  }
  const start=feed.bars.findIndex(bar=>bar.session_date>=from);
  const end=feed.bars.findLastIndex(bar=>bar.session_date<=to);
  if(start<0||end<start)throw Error('No 65m sessions in this range');
  return {feed,start,end};
}

if (typeof module !== 'undefined') module.exports = {cumulative, normalized, viewport, hotPreset, loadPropRange};
else {
  let request;
  window.mountProp = function(root) {
    const original = document.createElement('div');
    original.append(...root.childNodes);
    const toggle = document.createElement('div'), panel = document.createElement('section');
    toggle.className='stock-views prop-switch';
    toggle.innerHTML='<button aria-pressed="true">EOD Table</button><button aria-pressed="false">65m Spaghetti</button>';
    const toolbar=document.createElement('div');
    toolbar.className='prop-toolbar';
    toolbar.append(toggle);
    root.append(toolbar,original,panel);
    panel.hidden=true;
    toggle.onclick=async e=>{
      if (e.target.tagName!=='BUTTON') return;
      const chart=e.target===toggle.lastChild;
      for(const b of toggle.children) b.setAttribute('aria-pressed',String(b===e.target));
      toolbar.classList.toggle('chart-mode',chart);
      toggle.firstChild.textContent=chart?'EOD':'EOD Table';
      toggle.lastChild.textContent=chart?'65m':'65m Spaghetti';
      original.hidden=chart;
      panel.hidden=!chart;
      if (!chart || panel.querySelector('canvas')) return;
      panel.textContent='Loading 65m bars…';
      try {
        request ??= fetch('./prop16_intraday.json?t='+Date.now(),{cache:'no-store'}).then(r=>{
          if (!r.ok) throw Error();
          return r.json();
        });
        const feed=await request;
        if (panel.isConnected && !panel.hidden && !panel.querySelector('canvas')) plot(panel,feed,toolbar);
      } catch {
        request=null;
        panel.innerHTML='<p role="status">65m data unavailable. Select 65m Spaghetti to retry.</p>';
      }
    };
  };
}

function plot(panel,hot,toolbar) {
  const settings={returns:'RTH',mode:'β+Vol',zoom:'5D',overlay:true};
  let engine,feed=hot,index,history=hot.qqq_ohlc.map(q=>q?.[3]),pending=0;
  const controls=document.createElement('div');
  const {chart,dateBar,legend}=RadarCanvas.chartRows(panel);
  controls.className='prop-controls';
  toolbar.append(controls);
  for(const [key,items] of Object.entries({returns:['RTH','Total'],mode:['Raw','Vol','β+Vol'],zoom:[...Object.keys(propPresets),'1M'],overlay:['QQQ']})){
    const group=document.createElement('div');
    group.className='stock-views';
    for(const label of items){
      const button=document.createElement('button');
      button.textContent=label;
      button.dataset.key=key;
      button.onclick=()=>{
        settings[key]=key==='overlay'?!settings.overlay:label;
        if(key==='overlay')engine.pane(settings.overlay);
        else if(key==='zoom')selectPreset(label);
        else engine.refresh();
      };
      group.append(button);
    }
    (key==='zoom'?dateBar:controls).append(group);
  }
  const status=document.createElement('output');
  status.className='small range65-status';
  status.setAttribute('role','status');
  status.hidden=true;
  const bounds=()=>({
    from:Daily.archiveStart65(index)??hot.bars[0].session_date,
    to:hot.bars.at(-1).session_date
  });
  async function prepare(){
    index??=await Daily.load65Index();
  }
  const setDates=Daily.datePicker65(dateBar,bounds,prepare,apply,()=>selectPreset('5D'),{
    resetLabel:'5D',maxSessions:propMaxSessions,countSessions:window=>knownPropSessions(hot,index,window)
  });
  dateBar.append(status);
  function notice(message=''){
    status.textContent=message;
    status.hidden=!message;
  }
  function show(next,label){
    feed=next.feed;
    history=feed.qqq_ohlc.map(q=>q?.[3]);
    cacheKey=null;
    settings.zoom=label;
    engine.setRange(next.start,next.end,feed.bars.length);
  }
  async function apply(window,label=null){
    const id=++pending;
    notice('Loading 65m range…');
    try {
      if(label==='1M'){
        await prepare();
        if(id!==pending)return;
        if(!index)throw Error('65m archive unavailable');
        const {from,to}=bounds();
        window={from:[from,Daily.monthsBack(to,1)].sort().at(-1),to};
      }
      const next=await loadPropRange(hot,window,Daily,index);
      if(id!==pending)return;
      show(next,label);
      notice();
    }catch(error){
      if(id===pending)notice(error.message===propRangeLimit?propRangeLimit:'65m range unavailable');
    }
  }
  function selectPreset(label){
    if(label==='1M')return apply(null,label);
    pending++;
    notice();
    show(hotPreset(hot,label),label);
  }
  const signed=(n,d,unit)=>Number.isFinite(n)?(n>0?'+':'')+n.toFixed(d)+unit:'—';
  const pct=n=>Number.isFinite(n)?signed(n*100,1,'%'):'—';
  function header(line,i){
    if(!line)return ['PROP 16 · 65m · '+settings.returns];
    const {name,points,row}=line;
    const value=settings.mode.includes('Vol')?signed(points[i],2,'σ'):pct(points[i]);
    if(view.bars[i].session_date<hot.bars[0].session_date)return [name+' '+value];
    return [name+' '+value+' · RTH '+pct(row.rth_pct)+' · Gap '+pct(row.gap_pct),
      (row.svr_warn?'SVR-WARN  ':'')+'Skew Z '+signed(row.skew_z,1,'')];
  }
  let view,cacheKey;
  function model({start,end}){
    const key=[start,end,settings.returns,settings.mode].join('/');
    if(key!==cacheKey){
      view=viewport(feed,start,end,settings.returns==='RTH',settings.mode);
      view.unit=settings.mode.includes('Vol')?'σ':'%';
      view.history=history;
      cacheKey=key;
    }
    return view;
  }
  for(const name of Object.keys(feed.symbols)){
    const b=document.createElement('button');
    b.textContent=name;

    b.onclick=()=>engine.select(name);
    b.onpointerenter=e=>{if(e.pointerType==='mouse')engine.preview(name)};
    b.onpointerleave=()=>engine.preview(null);
    legend.append(b);
  }
  function update({start,end},locked,focus,colors){
    for(const b of [...controls.querySelectorAll('[data-key]'),...dateBar.querySelectorAll('[data-key]')]){
      const value=settings[b.dataset.key];
      b.setAttribute('aria-pressed',String(value===true||value===b.textContent));
    }
    const ranked=[...colors.keys()];
    for(const b of legend.children){
      const rank=ranked.indexOf(b.textContent);
      b.style.order=rank<0?ranked.length:rank;
      const color=colors.get(b.textContent);
      b.style.color=b.textContent===locked?'#91f5ff':color?.startsWith('#')?color:'#9daac0';
      b.setAttribute('aria-pressed',String(b.textContent===locked));
      b.style.opacity=focus&&focus!==b.textContent?'.5':'1';
    }
    setDates({from:feed.bars[start].session_date,to:feed.bars[end].session_date});
  }
  engine=RadarCanvas.mount(chart,{length:feed.bars.length,model,update,header,controls,dateBar,
    history,benchmark:'QQQ'});
  const {start,end}=hotPreset(hot);
  engine.setRange(start,end);
}
