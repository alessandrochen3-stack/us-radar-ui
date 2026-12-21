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
  return value;
}

function viewport(feed,start,end,rth,mode) {
  const bars = feed.bars.slice(start,end+1), candles = feed.qqq_ohlc.slice(start,end+1);
  const market = cumulative(bars,candles.map(c=>c?.[0]),candles.map(c=>c?.[3]),rth);
  const horizon=Math.sqrt(Math.max(1,end-start));
  const lines = Object.entries(feed.symbols).map(([name,row])=>{
    const returns = cumulative(bars,row.open.slice(start,end+1),row.close.slice(start,end+1),rth);
    return {name,row,
      points:returns.map((v,j)=>normalized(v,market[j],row,mode,horizon))};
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

function plot(panel,feed,toolbar) {
  const settings={returns:'RTH',mode:'β+Vol',zoom:'5D',overlay:true};
  let engine;
  const controls=document.createElement('div'), chart=document.createElement('div');
  const legend=document.createElement('div');
  controls.className='prop-controls';
  chart.className='prop-plot';
  legend.className='prop-legend';
  toolbar.append(controls);
  panel.replaceChildren(chart,legend);
  for(const [key,items] of Object.entries({returns:['RTH','Total'],mode:['Raw','Vol','β+Vol'],zoom:['3D','5D','10D','15D'],overlay:['QQQ']})){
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
  const reset=document.createElement('button');
  reset.textContent='↺';
  reset.title='Reset to latest 5D';
  reset.onclick=()=>engine.reset();
  const stamp=document.createElement('span');
  anchor.append(stamp,reset);
  controls.append(anchor);
  const signed=(n,d,unit)=>Number.isFinite(n)?(n>0?'+':'')+n.toFixed(d)+unit:'—';
  const pct=n=>Number.isFinite(n)?signed(n*100,1,'%'):'—';
  function header(line,i){
    if(!line)return ['PROP 16 · 65m · '+settings.returns];
    const {name,points,row}=line;
    const value=settings.mode.includes('Vol')?signed(points[i],2,'σ'):pct(points[i]);
    return [name+' '+value+' · RTH '+pct(row.rth_pct)+' · Gap '+pct(row.gap_pct),
      (row.svr_warn?'SVR-WARN  ':'')+'Skew Z '+signed(row.skew_z,1,'')];
  }
  let view,cacheKey;
  function model({start,end}){
    const key=[start,end,settings.returns,settings.mode].join('/');
    if(key!==cacheKey){
      view=viewport(feed,start,end,settings.returns==='RTH',settings.mode);
      view.unit=settings.mode.includes('Vol')?'σ':'%';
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
    settings.zoom=(end-start+1)/6+'D';
    for(const b of controls.querySelectorAll('[data-key]')){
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
    const bar=feed.bars[start];
    stamp.textContent=bar.session_date.slice(5)+' '+bar.ts.slice(11,16);
  }
  engine=RadarCanvas.mount(chart,{length:feed.bars.length,model,update,header,
    history:feed.qqq_ohlc.map(q=>q?.[3]),benchmark:'QQQ'});
}
