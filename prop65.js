'use strict';

function cumulative(bars, opens, closes, rth) {
  let wealth = 1;
  return bars.map(({slot,session_date},i) => {
    const price = closes[i];
    if (!(price > 0) || !(closes[0] > 0)) return null;
    if (!i) return 0;
    if (!rth) return price/closes[0]-1;
    const opening = rth && slot === 0;
    if (rth && !opening && bars[i-1].session_date !== session_date) return null;
    const base = opening ? opens[i] : closes[i-1];
    if (!(base > 0)) return null;
    wealth *= price/base;
    return wealth-1;
  });
}

function normalized(value,market,row,mode) {
  if (!Number.isFinite(value)) return null;
  if (mode === 'Beta' || mode === 'β+Vol') {
    if (!Number.isFinite(market) || !Number.isFinite(row.beta_qqq)) return null;
    value -= row.beta_qqq*market;
  }
  if (mode === 'Vol' || mode === 'β+Vol') {
    if (!(row.sigma_1d > 0)) return null;
    value /= row.sigma_1d/Math.sqrt(6);
  }
  return value;
}

function viewport(feed,start,end,rth,mode) {
  const bars = feed.bars.slice(start,end+1), candles = feed.qqq_ohlc.slice(start,end+1);
  const market = cumulative(bars,candles.map(c=>c?.[0]),candles.map(c=>c?.[3]),rth);
  const lines = Object.entries(feed.symbols).map(([name,row],i)=>{
    const returns = cumulative(bars,row.open.slice(start,end+1),row.close.slice(start,end+1),rth);
    return {name,row,color:'hsl('+((164+i*137.5)%360)+' 80% 70%)',
      points:returns.map((v,j)=>normalized(v,market[j],row,mode))};
  });
  return {bars,candles,lines};
}

if (typeof module !== 'undefined') module.exports = {cumulative, normalized, viewport};
else {
  let request;
  window.mountProp = function(root) {
    const original = document.createElement('div');
    original.append(...root.childNodes);
    const toggle = document.createElement('div'), panel = document.createElement('section');
    toggle.className='stock-views prop-switch';
    toggle.innerHTML='<button aria-pressed="true">EOD Table</button><button aria-pressed="false">65m Spaghetti</button>';
    root.append(toggle,original,panel);
    panel.hidden=true;
    toggle.onclick=async e=>{
      if (e.target.tagName!=='BUTTON') return;
      const chart=e.target===toggle.lastChild;
      for(const b of toggle.children) b.setAttribute('aria-pressed',String(b===e.target));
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
        if (panel.isConnected && !panel.hidden && !panel.querySelector('canvas')) plot(panel,feed);
      } catch {
        request=null;
        panel.innerHTML='<p role="status">65m data unavailable. Select 65m Spaghetti to retry.</p>';
      }
    };
  };
}

function plot(panel,feed) {
  const settings={returns:'RTH-Only',mode:'β+Vol',zoom:'5D',overlay:true};
  let engine;
  const controls=document.createElement('div'), chart=document.createElement('div');
  const legend=document.createElement('div'), hud=document.createElement('div');
  controls.className='prop-controls';
  chart.className='prop-plot';
  legend.className='stock-views prop-legend';
  hud.className='prop-hud';
  panel.replaceChildren(controls,hud,chart,legend);
  for(const [key,items] of Object.entries({returns:['RTH-Only','Total'],mode:['Raw','Beta','Vol','β+Vol'],zoom:['3D','5D','10D','15D'],overlay:['QQQ']})){
    const group=document.createElement('div');
    group.className='stock-views';
    for(const label of items){
      const button=document.createElement('button');
      button.textContent=label;
      button.dataset.key=key;
      button.onclick=()=>{
        settings[key]=key==='overlay'?!settings.overlay:label;
        if(key==='overlay')engine.pane(settings.overlay);
        else if(key==='zoom')engine.preset(6*parseInt(label));
        else engine.refresh();
      };
      group.append(button);
    }
    controls.append(group);
  }
  const anchor=document.createElement('small');
  controls.append(anchor);
  const pct=n=>Number.isFinite(n)?(100*n).toFixed(2)+'%':'—';
  const number=n=>Number.isFinite(n)?n.toFixed(2):'—';
  const format=n=>settings.mode.includes('Vol')?(Number.isFinite(n)?number(n)+'σ':'—'):pct(n);
  const time=bar=>bar.session_date+' '+bar.ts.slice(11,16)+' ET';
  let view,cacheKey;
  function model({start,end}){
    const key=[start,end,settings.returns,settings.mode].join('/');
    if(key!==cacheKey){
      view=viewport(feed,start,end,settings.returns==='RTH-Only',settings.mode);
      cacheKey=key;
    }
    return view;
  }
  for(const {name,color} of model({start:0,end:0}).lines){
    const b=document.createElement('button');
    b.textContent=name;
    b.style.color=color;
    b.onclick=()=>engine.select(name);
    b.onpointerenter=e=>{if(e.pointerType==='mouse')engine.preview(name)};
    b.onpointerleave=()=>engine.preview(null);
    legend.append(b);
  }
  function update({start,end},bar,candle,line,i,locked,focus){
    settings.zoom=(end-start+1)/6+'D';
    for(const b of controls.querySelectorAll('button')){
      const value=settings[b.dataset.key];
      b.setAttribute('aria-pressed',String(value===true||value===b.textContent));
    }
    for(const b of legend.children){
      b.setAttribute('aria-pressed',String(b.textContent===locked));
      b.style.opacity=focus&&focus!==b.textContent?'.5':'1';
    }
    anchor.textContent='Anchor: '+time(feed.bars[start]).slice(5);
    const [o,h,l,c]=candle||[];
    const {row,points,color,name}=line;
    hud.innerHTML=esc(time(bar))+' · slot '+esc(String(bar.slot))+(bar.is_partial?' · partial':'')+
      '<br><strong>QQQ</strong> O '+number(o)+' H '+number(h)+' L '+number(l)+' C '+number(c)+' '+pct(o>0&&c>0?c/o-1:null)+
      '<br><b style="color:'+color+'">'+esc(name)+'</b> <strong>'+settings.mode+' '+format(points[i])+'</strong>'+
      ' · Latest RTH% '+pct(row.rth_pct)+' · Gap% '+pct(row.gap_pct)+'<br>'+
      (row.svr_warn?'<span class="prop-warn">SVR-WARN '+esc(row.svr_date||'—')+'</span> ':'')+
      '<span>Skew Z '+number(row.skew_z)+' '+esc(row.skew_date||'—')+'</span>';
  }
  engine=RadarCanvas.mount(chart,{length:feed.bars.length,model,update,format,benchmark:'QQQ'});
}
