'use strict';

const RadarCanvas = (() => {
  const clamp = (v,min,max) => Math.max(min,Math.min(max,v));
  const paneRatio=v=>Number.isFinite(v)?clamp(v,.20,.60):.32;
  function bounds(n,left,count,minimum=6) {
    count=clamp(Math.round(count),Math.min(minimum,n),n);
    const start=clamp(Math.round(left),0,n-count);
    return {start,end:start+count-1};
  }
  function preset(n,end,count,minimum) {
    return bounds(n,end-count+1,count,minimum);
  }
  function zoom(n,center,fraction,count,minimum) {
    const size=bounds(n,0,count,minimum).end+1;
    return bounds(n,center-fraction*(size-1),size,minimum);
  }
  // Input sorted from top to bottom. Backfill after pushing clusters down.
  function spread(positions,top,bottom,gap=14) {
    let edge=top;
    const out=positions.map(y=>{
      const next=Math.max(edge,y);
      edge=next+gap;
      return next;
    });
    for(let i=out.length-1;i>=0;i--){
      out[i]=Math.min(out[i],bottom);
      bottom=out[i]-gap;
    }
    return out;
  }
  const leaders=['#00e676','#26a69a','#4dd0e1','#80cbc4','#a5d6a7'];
  const laggards=['#ff5252','#ff7043','#ff8a65','#ef9a9a','#ffab91'];
  const middle='rgba(155, 168, 188, 0.25)', cyan='#91f5ff';
  function rank(lines){
    const sorted=lines.filter(l=>Number.isFinite(l.points.at(-1)))
      .sort((a,b)=>b.points.at(-1)-a.points.at(-1));
    return sorted.map((line,i)=>{
      const last=sorted.length-1-i;
      const color=(i<=last?leaders[i]:laggards[last])||middle;
      return {...line,color};
    });
  }
  function badges(sorted,capacity,focus){
    const first=Math.ceil(capacity/2);
    const list=sorted.filter((_,i)=>i<first||i>=sorted.length-(capacity-first));
    const active=sorted.find(l=>l.name===focus);
    if(capacity && active && !list.includes(active))list[first-1]=active;
    return list;
  }
  const canHide=name=>name!=='SPY'&&name!=='QQQ';
  const visibleLines=(lines,hidden)=>lines.filter(l=>!canHide(l.name)||!hidden.has(l.name));
  function yDomain(lines,manual){
    if(manual)return manual;
    let lo=0,hi=0;
    for(const {points} of lines){
      for(const value of points){
        if(!Number.isFinite(value))continue;
        lo=Math.min(lo,value);
        hi=Math.max(hi,value);
      }
    }
    return hi>lo?{lo,hi}:{lo:-.5,hi:.5};
  }
  function dragY({lo,hi},dy,height,pan){
    const span=hi-lo,mid=(lo+hi)/2;
    if(pan){
      const offset=span*dy/height;
      return {lo:lo+offset,hi:hi+offset};
    }
    const half=span/2*Math.exp(clamp(dy/height*2,-4,4));
    return {lo:mid-half,hi:mid+half};
  }

  function ticks(min,max,height){
    if(!(max>min))return Number.isFinite(min)?[min]:[];
    const rough=(max-min)/clamp(Math.floor(height/40),1,9);
    const scale=10**Math.floor(Math.log10(rough));
    const step=[1,2,2.5,5,10].find(n=>n*scale>=rough)*scale;
    const out=[];
    for(let i=Math.ceil(min/step-1e-9);i<=Math.floor(max/step+1e-9);i++)
      out.push(Number((i*step).toPrecision(10)));
    return out;
  }
  const candleWidth=pitch=>clamp(pitch*.72,1.5,54);
  function candleDomain(quotes){
    if(!quotes.length)return {lo:0,hi:1};
    const high=Math.max(...quotes.map(b=>b[1])),low=Math.min(...quotes.map(b=>b[2]));
    const pad=(high-low||Math.max(Math.abs(high)*.01,1))*.07;
    return {lo:low-pad,hi:high+pad};
  }
  function box(c,x,y,w,h,color,r=5){
    c.fillStyle=color;
    c.beginPath();
    c.roundRect(x,y,w,h,r);
    c.fill();
  }
  function badge(c,text,x,y,width,bg,color){
    box(c,x,y-9,width,18,bg);
    c.strokeStyle='#ffffff22';
    c.stroke();
    c.textAlign='center';
    c.fillStyle=color;
    c.fillText(text,x+width/2,y+.5,width-5);
  }
  function surface(canvas) {
    const w=canvas.clientWidth,h=canvas.clientHeight,d=devicePixelRatio||1;
    if(!w||!h)return;
    if(canvas.width!==Math.round(w*d))canvas.width=Math.round(w*d);
    if(canvas.height!==Math.round(h*d))canvas.height=Math.round(h*d);
    const ctx=canvas.getContext('2d');
    ctx.setTransform(d,0,0,d,0,0);
    ctx.clearRect(0,0,w,h);
    ctx.font='11px ui-monospace, monospace';
    ctx.textBaseline='middle';
    return {ctx,w,h,d};
  }
  function stroke(ctx,x,y,right,bottom,color) {
    ctx.strokeStyle=color;
    ctx.beginPath();
    ctx.moveTo(x,y);
    ctx.lineTo(right,bottom);
    ctx.stroke();
  }
  function chartRows(panel){
    const chart=document.createElement('div'),dateBar=document.createElement('div');
    const legend=document.createElement('div');
    chart.className='prop-plot';
    dateBar.className='chart-date-bar';
    legend.className='prop-legend';
    panel.replaceChildren(chart,dateBar,legend);
    return {chart,dateBar,legend};
  }

  function mount(root,{length,model,update,header,history,benchmark,initial=30,minimum=6,controls,dateBar}) {
    function makeCanvas(title){
      const canvas=document.createElement('canvas');
      canvas.setAttribute('aria-label',title);
      return canvas;
    }
    const top=makeCanvas('Performance'),lower=makeCanvas(benchmark),rail=makeCanvas('Visible range');
    root.append(top,lower);
    if(dateBar)dateBar.prepend(rail);
    else root.append(rail);
    let n=length;
    let range=preset(n,n-1,initial,minimum),frame,locked,hover,cursor,layout,manualY,yContext;
    const hidden=new Set();
    const tools=document.createElement('div'),autoY=document.createElement('button');
    const hiddenMenu=document.createElement('details'),hiddenLabel=document.createElement('summary');
    const hiddenList=document.createElement('div');
    tools.className='canvas-tools';
    hiddenList.className='canvas-hidden-list';
    autoY.textContent='Auto Y';
    autoY.hidden=hiddenMenu.hidden=true;
    autoY.onclick=resetY;
    root.addEventListener('reset-y',resetY);
    hiddenMenu.append(hiddenLabel,hiddenList);
    tools.append(autoY,hiddenMenu);
    if(controls)controls.append(tools);
    else root.insertBefore(tools,rail);
    function refreshHidden(){
      hiddenMenu.hidden=!hidden.size;
      if(!hidden.size)hiddenMenu.open=false;
      hiddenLabel.textContent='Hidden ('+hidden.size+')';
      hiddenList.replaceChildren();
      for(const name of [...hidden,'']){
        const b=document.createElement('button');
        b.textContent=name||'Show All';
        if(name)b.setAttribute('aria-label','Restore '+name);
        b.onclick=()=>{
          if(name)hidden.delete(name);
          else hidden.clear();
          refreshHidden();
          clear();
          (hidden.size?hiddenLabel:top).focus({preventScroll:true});
        };
        hiddenList.append(b);
      }
    }
    function hide(name){
      if(!name||!canHide(name))return;
      hidden.add(name);
      if(locked===name)locked=null;
      refreshHidden();
      clear();
    }
    function resetY(){
      manualY=null;
      clear();
    }
    top.tabIndex=0;
    const handle=document.createElement('div');
    handle.className='pane-splitter';
    root.insertBefore(handle,dateBar?null:rail);
    const storageKey='radar.benchmarkRatio';
    let ratio=.32,dragPane;
    try{ratio=paneRatio(parseFloat(localStorage.getItem(storageKey)))}catch{}
    handle.onpointerdown=e=>{
      if(dragPane||e.button!==0)return;
      handle.setPointerCapture(e.pointerId);
      dragPane={id:e.pointerId,y:e.clientY,ratio,height:top.clientHeight+lower.clientHeight};
    };
    handle.onpointermove=e=>{
      if(e.pointerId!==dragPane?.id)return;
      ratio=paneRatio(dragPane.ratio+(dragPane.y-e.clientY)/dragPane.height);
      schedule();
    };
    handle.onlostpointercapture=handle.onpointercancel=handle.onpointerup=e=>{
      if(e.pointerId!==dragPane?.id)return;
      dragPane=null;
      try{localStorage.setItem(storageKey,String(ratio))}catch{}
    };
    const count=()=>range.end-range.start+1;
    function schedule(){
      frame ||= requestAnimationFrame(draw);
    }
    function change(next){
      range=next;
      cursor=hover=null;
      schedule();
    }
    function select(name){
      locked=name===locked||hidden.has(name)?null:name;
      hover=null;
      schedule();
    }
    function draw(){
      frame=0;
      top.style.flexGrow=1-ratio;
      lower.style.flexGrow=ratio;
      const main=surface(top);
      if(!main)return;
      const view=model(range,locked,hidden);
      const {bars,candles,unit}=view;
      const lines=visibleLines(view.lines,hidden);
      const label=view.benchmark??benchmark;
      lower.setAttribute('aria-label',label);
      handle.style.top=main.h+'px';
      const {ctx,w,h}=main;
      const left=5,right=w-61;
      const pitch=(right-left)/bars.length,x=i=>left+(i+.5)*pitch;
      const context=unit+'/'+label;
      if(context!==yContext)manualY=null;
      yContext=context;
      const domain=yDomain(lines,manualY);
      const {lo,hi}=domain;
      autoY.hidden=!manualY;
      const bottom=h-(lower.hidden?26:14),start=34;
      const y=v=>start+(hi-v)/(hi-lo||1)*(bottom-start);
      const ranked=rank(lines);
      const index=cursor?.i??bars.length-1;
      const focus=locked||hover;
      const selected=lines.find(l=>l.name===focus)||cursor?.nearest||ranked[0];
      const capacity=Math.min(w<730?10:16,1+Math.floor((bottom-start)/21));
      const missing=lines.find(l=>l.name===focus&&!Number.isFinite(l.points.at(-1)));
      const labels=badges(ranked,capacity-Number(!!missing),focus);
      if(missing)labels.push(missing);
      const rows=spread(labels.map(l=>l===missing?bottom:y(l.points.at(-1))),start,bottom,21);
      layout={left,right,pitch,lines,y,rows,labels,domain,start,bottom};
      const controlsWidth=tools.offsetWidth;
      function grid(c,base,min,max,project,suffix,dates,live){
        let next=0;
        bars.forEach((b,i)=>{
          if(b.slot!==0)return;
          const px=x(i)-pitch/2;
          c.setLineDash([3,5]);
          stroke(c,px,24,px,base,'#354159');
          c.setLineDash([]);
          if(dates&&px>=next&&px+40<=right){
            c.fillStyle='#9daac0';
            c.fillText(b.session_date.slice(5),px,base+12);
            next=px+43;
          }
        });
        const labels=[];
        for(const v of ticks(min,max,base-start)){
          const py=Math.round(project(v))+.5;
          if(!v)c.setLineDash([3,3]);
          stroke(c,left,py,right,py,v?'#232c3d':'#59677e');
          c.setLineDash([]);
          if(Math.abs(py-live)<17)continue;
          const text=suffix?(v>0?'+':'')+v+suffix:'$'+v;
          labels.push({text,py});
        }
        return labels;
      }
      function drawTicks(c,labels,axisRight){
        c.textAlign='right';
        for(const {text,py} of labels){
          const width=Math.min(53,c.measureText(text).width)+4;
          c.fillStyle='#10141edd';
          c.fillRect(axisRight-width-2,py-7,width,14);
          c.fillStyle='#9daac0';
          c.fillText(text,axisRight-4,py,53);
        }
      }
      function cross(c,height){
        if(!cursor)return;
        c.setLineDash([4,3]);
        stroke(c,x(index),24,x(index),height,'#b8c5d5');
        c.setLineDash([]);
        if(c!==ctx||lower.hidden){
          const bar=bars[index];
          badge(c,bar.ts ? bar.session_date.slice(5)+' '+bar.ts.slice(11,16) : bar.session_date,
            clamp(x(index)-44,0,w-88),height+12,88,'#354159','#ebeff8');
        }
      }
      const factor=unit==='%'?100:1;
      const tickLabels=grid(ctx,bottom,lo*factor,hi*factor,v=>y(v/factor),unit,lower.hidden);
      ctx.save();
      ctx.beginPath();
      ctx.rect(left,start-1,right-left,bottom-start+2);
      ctx.clip();
      ctx.lineJoin='round';
      const colors=new Map(ranked.map(l=>[l.name,l.color]));
      const color=l=>l.name===focus?cyan:colors.get(l.name)||middle;
      const weight=l=>l.name===focus?2.2:color(l)===middle?1:1.8;
      for(const line of [...lines].sort((a,b)=>weight(a)-weight(b))){
        const showJumps=line.jumps&&(focus?line.name===focus:color(line)!==middle);
        ctx.globalAlpha=focus&&line.name!==focus ? .18:1;
        ctx.lineWidth=weight(line);
        ctx.strokeStyle=color(line);
        ctx.beginPath();
        let pen=false;
        line.points.forEach((v,i)=>{
          if(!Number.isFinite(v)){pen=false;return}
          if(pen&&!(showJumps&&line.jumps[i]))ctx.lineTo(x(i),y(v));else ctx.moveTo(x(i),y(v));
          pen=true;
        });
        ctx.stroke();
        if(showJumps)line.jumps.forEach((jump,i)=>{
          const v=line.points[i],prev=line.points[i-1];
          if(!jump||!Number.isFinite(v))return;
          if(Number.isFinite(prev)){
            ctx.setLineDash([3,3]);
            stroke(ctx,x(i-1),y(prev),x(i),y(v),color(line));
            ctx.setLineDash([]);
          }
          ctx.beginPath();
          ctx.arc(x(i),y(v),3,0,Math.PI*2);
          ctx.stroke();
        });
      }
      ctx.restore();
      drawTicks(ctx,tickLabels,right);
      ctx.font='600 11px system-ui';
      labels.forEach((l,i)=>{
        ctx.globalAlpha=focus&&l.name!==focus ? .45:1;
        const removable=(l.name===hover||l.name===locked)&&canHide(l.name);
        const ink=color(l)===middle?'#9daac0':color(l);
        badge(ctx,l.name,right+2,rows[i],removable?39:53,'#1c2332',ink);
        if(removable)badge(ctx,'×',right+41,rows[i],14,'#273248',ink);
      });
      ctx.globalAlpha=1;
      cross(ctx,bottom);
      if(cursor&&Number.isFinite(selected?.points[index])&&y(selected.points[index])>=start&&y(selected.points[index])<=bottom){
        ctx.fillStyle=color(selected);
        ctx.beginPath();
        ctx.arc(x(index),y(selected.points[index]),4,0,Math.PI*2);
        ctx.fill();
      }
      const [title,flag]=header((focus||cursor)&&selected,index);
      ctx.textAlign='left';
      ctx.fillStyle=focus?cyan:'#ebeff8';
      const flagWidth=flag?ctx.measureText(flag).width+14:0;
      ctx.fillText(title,8,14,Math.max(1,w-22-flagWidth-controlsWidth));
      if(flag)badge(ctx,flag,Math.min(w-6-flagWidth-controlsWidth,ctx.measureText(title).width+16),14,flagWidth,
        flag.includes('WARN')?'#56232e':'#1c2332','#ebeff8');
      if(!lower.hidden){
        const {ctx:c,h:height,d}=surface(lower);
        const base=height-24;
        const valid=bar=>bar?.length>=4&&bar.slice(0,4).every(Number.isFinite);
        const quotes=candles.filter(valid);
        const {lo:low,hi:high}=candleDomain(quotes);
        const price=v=>start+(high-v)/(high-low)*(base-start);
        const snap=v=>Math.round(v*d)/d;
        const tint=bar=>bar[3]>=bar[0]?'#26a69a':'#ef5350';
        const last=quotes.at(-1);
        const priceLabels=last?grid(c,base,low,high,price,'',true,price(last[3])):[];
        const body=candleWidth(pitch);
        c.save();
        c.beginPath();
        c.rect(left,0,right-left,height);
        c.clip();
        candles.forEach((bar,i)=>{
          if(!valid(bar))return;
          const [o,h,l,close]=bar;
          c.fillStyle=tint(bar);
          c.fillRect(snap(x(i)-.5),snap(price(h)),1,Math.max(1,snap(price(l))-snap(price(h))));
          c.fillRect(x(i)-body/2,snap(price(Math.max(o,close))),body,Math.max(1,Math.abs(snap(price(close))-snap(price(o)))));
        });
        c.restore();
        drawTicks(c,priceLabels,w);
        cross(c,base);
        c.font='600 11px system-ui';
        if(last)badge(c,'$'+last[3].toFixed(2),right+2,price(last[3]),53,tint(last),'#090f18');
        c.textAlign='left';
        c.fillStyle='#ebeff8';
        const bar=candles[index];
        const change=valid(bar)&&quotes[0][3]>0?(bar[3]/quotes[0][3]-1)*100:0;
        const quote=!valid(bar)?'—':cursor?
          [...'OHLC'].map((k,j)=>k+' '+bar[j].toFixed(2)).join('  '):
          '$'+bar[3].toFixed(2)+' ('+(change>0?'+':'')+change.toFixed(1)+'%)';
        c.fillText(label+' · '+quote,8,14,w-16);
      }
      const {ctx:r,h:rh}=surface(rail);
      const a=w*range.start/n,b=w*(range.end+1)/n;
      box(r,0,3,w,rh-6,'#151b28');
      const trail=view.history??history;
      const closes=trail.filter(Number.isFinite);
      const min=Math.min(...closes),span=Math.max(...closes)-min||1;
      r.beginPath();
      trail.forEach((v,i)=>{
        if(Number.isFinite(v))r.lineTo((i+.5)*w/n,rh-7-(v-min)/span*(rh-14));
      });
      r.strokeStyle='#7189b0';
      r.stroke();
      box(r,a,3,b-a,rh-6,'#497ff53d');
      r.strokeStyle='#85afff';
      r.stroke();
      for(const edge of [a,b]){
        const px=clamp(edge-4,0,w-8);
        box(r,px,2,8,rh-4,'#85afff',4);
        box(r,px+3,rh/2-5,2,10,'#233657');
      }
      update(range,locked,focus,colors,hidden);
    }
    const pointers=new Map();
    let drag,pinch,timer,wheelSize,wheelTime=-Infinity;
    const fraction=x=>clamp((x-layout.left)/(layout.right-layout.left),0,1);
    const labelAt=({x,y,canvas})=>canvas===top&&x>=layout.right
      ? layout.labels.find((_,j)=>Math.abs(layout.rows[j]-y)<=9)?.name : undefined;
    function inspect({x,y,canvas}){
      const l=layout;
      const i=clamp(Math.floor((x-l.left)/l.pitch),0,count()-1);
      let nearest,distance=Infinity;
      hover=null;
      if(canvas===top){
        if(x>=l.right){
          hover=labelAt({x,y,canvas});
        }else{
          for(const line of l.lines){
            if(!Number.isFinite(line.points[i]))continue;
            const delta=Math.abs(l.y(line.points[i])-y);
            if(delta<distance){nearest=line;distance=delta}
          }
          if(distance<=8)hover=nearest.name;
        }
      }
      cursor={i,nearest};
      schedule();
      return hover;
    }
    function clear(){
      cursor=hover=null;
      schedule();
    }
    for(const canvas of [top,lower,rail]){
      function point(e){
        const rect=canvas.getBoundingClientRect();
        return {x:e.clientX-rect.left,y:e.clientY-rect.top,canvas};
      }
      canvas.onpointerdown=e=>{
        if(!layout||e.button!==0||pointers.size>=2)return;
        const p=point(e);
        canvas.setPointerCapture(e.pointerId);
        pointers.set(e.pointerId,p);
        const label=labelAt(p);
        const remove=label&&(label===locked||label===hover)&&p.x>=layout.right+41?label:null;
        clearTimeout(timer);
        clear();
        if(pointers.size===2){
          const [a,b]=pointers.values();
          pinch={distance:Math.max(1,Math.abs(a.x-b.x)),size:count(),
            center:range.start+fraction((a.x+b.x)/2)*(count()-1)};
          return;
        }
        drag={...p,...range,size:count()};
        if(canvas===top&&(p.x>=layout.right||e.shiftKey)){
          e.preventDefault();
          drag.vertical=p.x>=layout.right?'zoom':'pan';
          drag.domain=layout.domain;
          drag.height=Math.max(1,layout.bottom-layout.start);
          drag.remove=remove;
        }else if(canvas===rail){
          const a=canvas.clientWidth*range.start/n,b=canvas.clientWidth*(range.end+1)/n;
          drag.handle=Math.abs(a-p.x)<11?'left':Math.abs(b-p.x)<11?'right':'pan';
        }else if(e.pointerType!=='mouse'){
          timer=setTimeout(()=>{drag.hold=true;inspect(p)},250);
        }
      };
      canvas.onpointermove=e=>{
        if(!layout)return;
        const p=point(e);
        if(!pointers.has(e.pointerId)){
          if(!pointers.size&&canvas!==rail&&e.pointerType==='mouse'){
            const label=inspect(p);
            if(canvas===top)top.style.cursor=p.x<layout.right?'crosshair'
              : label&&p.x>=layout.right+41&&canHide(label)?'pointer':'ns-resize';
          }
          return;
        }
        pointers.set(e.pointerId,p);
        if(pinch){
          const [a,b]=pointers.values();
          change(zoom(n,pinch.center,fraction((a.x+b.x)/2),Math.max(minimum,pinch.size*pinch.distance/Math.max(1,Math.abs(a.x-b.x))),minimum));
          return;
        }
        if(drag.hold)return inspect(p);
        const dx=p.x-drag.x,dy=p.y-drag.y;
        if(!drag.moved&&(drag.vertical?Math.abs(dy):Math.hypot(dx,dy))<4)return;
        clearTimeout(timer);
        drag.moved=true;
        if(drag.vertical){
          e.preventDefault();
          manualY=dragY(drag.domain,dy,drag.height,drag.vertical==='pan');
          schedule();
          return;
        }
        const {start,end,size,handle}=drag;
        const delta=Math.round(handle?dx*n/canvas.clientWidth:-dx/layout.pitch);
        if(handle==='left')change(preset(n,end,clamp(size-delta,Math.min(minimum,n),end+1),minimum));
        else if(handle==='right')change(bounds(n,start,clamp(size+delta,Math.min(minimum,n),n-start),minimum));
        else change(bounds(n,start+delta,size,minimum));
      };
      function release(e){
        if(!pointers.delete(e.pointerId))return;
        clearTimeout(timer);
        if(pinch){
          pinch=null;
          drag={...pointers.values().next().value,...range,size:count(),moved:true};
        }else if(e.type==='pointerup'&&canvas!==rail){
          const p=point(e),dy=p.y-drag.y;
          if(drag.vertical&&(drag.moved||Math.abs(dy)>=4)){
            manualY=dragY(drag.domain,dy,drag.height,drag.vertical==='pan');
          }else if(!drag.moved&&!drag.hold){
            if(drag.remove&&labelAt(p)===drag.remove)hide(drag.remove);
            else select(inspect(p));
          }
        }
        clear();
      }
      canvas.onpointerup=canvas.onpointercancel=release;
      canvas.onlostpointercapture=e=>{
        if(pointers.has(e.pointerId)&&drag?.vertical&&(e.buttons&1)){
          canvas.setPointerCapture(e.pointerId);
          return;
        }
        release(e);
      };
      canvas.onpointerleave=()=>{if(!pointers.size)clear()};
      canvas.oncontextmenu=e=>{
        e.preventDefault();
        if(layout)hide(labelAt(point(e)));
      };
      if(canvas===top)canvas.ondblclick=e=>{
        if(layout&&point(e).x>=layout.right)resetY();
      };
      if(canvas!==rail)canvas.addEventListener('wheel',e=>{
        if(!layout)return;
        e.preventDefault();
        const f=fraction(point(e).x);
        const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?300:1);
        // Accumulate sub-bar trackpad deltas before snapping the visible span.
        if(e.timeStamp-wheelTime>180 || Math.round(wheelSize)!==count())wheelSize=count();
        wheelTime=e.timeStamp;
        wheelSize=clamp(wheelSize*Math.exp(clamp(delta*.0025,-1.5,1.5)),Math.min(n,minimum),n);
        change(zoom(n,range.start+f*(count()-1),f,wheelSize,minimum));
      },{passive:false});
    }
    let resolution;
    function watchResolution(){
      if(!globalThis.matchMedia)return;
      resolution=globalThis.matchMedia(`(resolution: ${globalThis.devicePixelRatio}dppx)`);
      resolution.addEventListener('change',onResolution,{once:true});
    }
    function onResolution(){
      if(!root.isConnected)return;
      watchResolution();
      schedule();
    }
    const observer=new ResizeObserver(()=>{
      if(root.isConnected)return schedule();
      observer.disconnect();
      resolution?.removeEventListener('change',onResolution);
    });
    observer.observe(root);
    for(const canvas of [top,lower,rail])observer.observe(canvas);
    watchResolution();
    schedule();
    return {select,preview(name){hover=name;schedule()},refresh:clear,resetY,
      reset(){change(preset(n,n-1,initial,minimum))},preset(size){change(preset(n,range.end,size,minimum))},
      setRange(start,end,newLength=n){
        n=newLength;
        resetY();
        const left=clamp(start,0,n-1);
        change({start:left,end:clamp(end,left,n-1)});
      },
      pane(show){handle.hidden=lower.hidden=!show;clear()}};
  }
  return {mount,chartRows,paneRatio,bounds,preset,zoom,spread,rank,badges,ticks,visibleLines,yDomain,dragY};
})();
if(typeof module!=='undefined')module.exports=RadarCanvas;
