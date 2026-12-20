'use strict';

function cumulative(bars, opens, closes, rth) {
  let wealth = 1;
  return bars.map(({slot,session_date},i) => {
    const price = closes[i];
    if (!(price > 0)) return null;
    const opening = rth && slot === 0;
    if (!i && !opening) return 0;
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

function viewport(feed,count,rth,mode) {
  const bars = feed.bars.slice(-count), candles = feed.qqq_ohlc.slice(-count);
  const market = cumulative(bars,candles.map(c=>c[0]),candles.map(c=>c[3]),rth);
  const lines = Object.entries(feed.symbols).map(([name,row],i)=>{
    const returns = cumulative(bars,row.open.slice(-count),row.close.slice(-count),rth);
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
      if (!chart || panel.querySelector('svg')) return;
      panel.textContent='Loading 65m bars…';
      try {
        request ??= fetch('./prop16_intraday.json?t='+Date.now(),{cache:'no-store'}).then(r=>{
          if (!r.ok) throw Error();
          return r.json();
        });
        const feed=await request;
        if (panel.isConnected && !panel.hidden) plot(panel,feed);
      } catch {
        request=null;
        panel.innerHTML='<p role="status">65m data unavailable. Select 65m Spaghetti to retry.</p>';
      }
    };
  };
}

function plot(panel,feed) {
  const settings={returns:'RTH-Only',mode:'β+Vol',zoom:'5D',overlay:true};
  let focus=null, inspect;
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
        draw();
      };
      group.append(button);
    }
    controls.append(group);
  }
  function draw(){
    for(const b of controls.querySelectorAll('button')){
      const value=settings[b.dataset.key];
      b.setAttribute('aria-pressed',String(value===true || value===b.textContent));
    }
    const {mode,zoom,overlay}=settings;
    const {bars,candles,lines}=viewport(feed,6*parseInt(zoom),settings.returns==='RTH-Only',mode);
    const width=chart.clientWidth, height=chart.clientHeight;
    const step=(width-55)/bars.length, x=i=>5+(i+.5)*step;
    const values=lines.flatMap(l=>l.points).filter(Number.isFinite);
    const top=Math.max(0,...values), low=Math.min(0,...values);
    const y=v=>14+(top-v)/(top-low||1)*(height-48);
    const fmt=v=>!Number.isFinite(v)?'—':mode.includes('Vol')?v.toFixed(2)+'σ':(v*100).toFixed(2)+'%';
    let svg='<svg width="100%" height="100%" aria-label="65 minute returns, Eastern time">';
    for(const v of new Set([top,0,low])){
      svg+='<path d="M5 '+y(v)+'H'+(width-50)+'" stroke="#384454"/><text x="'+(width-46)+'" y="'+(y(v)+4)+'">'+fmt(v)+'</text>';
    }
    let labelEnd=-1;
    bars.forEach((b,i)=>{
      if(b.slot!==0)return;
      const left=x(i)-step/2;
      svg+='<path stroke="#41505e" stroke-dasharray="3 5" d="M'+left+' 5V'+(height-22)+'"/>';
      if(left>labelEnd){
        svg+='<text x="'+left+'" y="'+(height-5)+'">'+esc(b.session_date.slice(5))+'</text>';
        labelEnd=left+38;
      }
    });
    if(overlay){
      const hi=Math.max(...candles.map(c=>c[1])),lo=Math.min(...candles.map(c=>c[2]));
      const scale=v=>20+(hi-v)/(hi-lo||1)*(height-60);
      candles.forEach(([o,h,l,c],i)=>{
        svg+='<g opacity=".26" stroke="'+(c>=o?'#7dcdb6':'#cc9299')+'"><path d="M'+x(i)+' '+scale(h)+'V'+scale(l)+'"/><path stroke-width="'+step*.57+'" d="M'+x(i)+' '+scale(o)+'V'+scale(c)+'"/></g>';
      });
    }
    legend.replaceChildren();
    for(const line of lines){
      let d='',pen='M';
      line.points.forEach((v,i)=>{
        if(v===null){pen='M';return}
        d+=pen+x(i)+' '+y(v);
        pen='L';
      });
      const selected=line.name===focus;
      svg+='<path fill="none" stroke="'+line.color+'" stroke-width="'+(selected?2.8:1.55)+'" opacity="'+(focus&&!selected?.15:.94)+'" d="'+d+'"/>';
      const b=document.createElement('button');
      b.textContent=line.name;
      b.style.color=line.color;
      b.setAttribute('aria-pressed',String(selected));
      b.onclick=()=>{focus=selected?null:line.name;draw()};
      legend.append(b);
    }
    chart.innerHTML=svg+'<path stroke="#ccdbe9" stroke-dasharray="3 3"/><circle r="4"/></svg>';
    const dot=chart.firstChild.lastChild, cross=dot.previousSibling;
    function show(i,py){
      const line=lines.find(l=>l.name===focus) || (py==null?lines[0]:
        lines.filter(l=>l.points[i]!=null).sort((a,b)=>Math.abs(y(a.points[i])-py)-Math.abs(y(b.points[i])-py))[0]||lines[0]);
      const {row,points,color,name}=line, v=points[i], bar=bars[i];
      const pct=n=>Number.isFinite(n)?(100*n).toFixed(2)+'%':'—';
      hud.innerHTML='<b style="color:'+color+'">'+esc(name)+'</b> '+esc(bar.session_date)+' '+esc(bar.ts.slice(11,16))+' ET '+(bar.is_partial?' · partial':'')+
        ' <strong>'+mode+' '+fmt(v)+'</strong><br>Latest RTH '+pct(row.rth_pct)+' · Gap '+pct(row.gap_pct)+
        (row.svr_warn?' <span class="prop-warn">SVR-WARN '+esc(row.svr_date)+'</span>':'')+
        ' <span>Skew Z '+(row.skew_z==null?'—':row.skew_z.toFixed(2))+' '+esc(row.skew_date)+'</span>';
      cross.setAttribute('d','M'+x(i)+' 4V'+(height-22)+(v==null?'':'M5 '+y(v)+'H'+(width-50)));
      dot.setAttribute('cx',x(i));dot.setAttribute('cy',v==null?-10:y(v));dot.setAttribute('fill',color);
    }
    inspect=e=>{
      const rect=chart.getBoundingClientRect();
      show(Math.max(0,Math.min(bars.length-1,Math.floor((e.clientX-rect.left-5)/step))),e.clientY-rect.top);
    };
    show(bars.length-1);
  }
  chart.onpointerdown=chart.onpointermove=e=>inspect(e);
  chart.oncontextmenu=e=>e.preventDefault();
  draw();
  const observer=new ResizeObserver(()=>{
    if(!chart.isConnected)observer.disconnect();
    else if(chart.clientWidth)draw();
  });
  observer.observe(chart);
}
