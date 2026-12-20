'use strict';

const RadarCanvas = (() => {
  const clamp = (v,min,max) => Math.max(min,Math.min(max,v));
  function bounds(n,left,count) {
    count=clamp(Math.round(count),Math.min(6,n),n);
    const start=clamp(Math.round(left),0,n-count);
    return {start,end:start+count-1};
  }
  function preset(n,end,count) {
    return bounds(n,end-count+1,count);
  }
  function zoom(n,center,fraction,count) {
    const size=bounds(n,0,count).end+1;
    return bounds(n,center-fraction*(size-1),size);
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
  function mount(root,{length:n,model,update,format,benchmark,initial=30}) {
    const [top,lower,rail]=['Performance',benchmark,'Visible range'].map(title=>{
      const canvas=document.createElement('canvas');
      canvas.setAttribute('aria-label',title);
      root.append(canvas);
      return canvas;
    });
    let range=preset(n,n-1,initial),frame,locked,hover,cursor,layout;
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
      locked=name===locked?null:name;
      hover=null;
      schedule();
    }
    function draw(){
      frame=0;
      const main=surface(top);
      if(!main)return;
      const {bars,candles,lines}=model(range);
      const {ctx,w,h}=main;
      const left=w<600?42:58,right=w-(w<600?58:80);
      const pitch=(right-left)/bars.length,x=i=>left+(i+.5)*pitch;
      const values=lines.flatMap(l=>l.points).filter(Number.isFinite);
      const hi=Math.max(0,...values),lo=Math.min(0,...values);
      const bottom=h-(lower.hidden?26:13);
      const y=v=>13+(hi-v)/(hi-lo||1)*(bottom-13);
      const ranked=lines.filter(l=>Number.isFinite(l.points.at(-1)))
        .sort((a,b)=>b.points.at(-1)-a.points.at(-1));
      const labels=ranked.slice(0,1+Math.floor((bottom-13)/14));
      const rows=spread(labels.map(l=>y(l.points.at(-1))),13,bottom);
      layout={left,right,pitch,lines,y,rows,labels};
      const index=cursor?.i??bars.length-1;
      const focus=locked||hover;
      const selected=lines.find(l=>l.name===focus)||cursor?.nearest||ranked[0]||lines[0];
      function sessions(c,height,dates){
        let next=0;
        bars.forEach((b,i)=>{
          if(b.slot!==0)return;
          const px=x(i)-pitch/2;
          c.setLineDash([3,5]);
          stroke(c,px,0,px,height,'#405062');
          c.setLineDash([]);
          if(dates&&px>=next){
            c.fillStyle='#92a5ba';
            c.fillText(b.session_date.slice(5),px,height+11);
            next=px+43;
          }
        });
      }
      function cross(c,height){
        if(!cursor)return;
        c.setLineDash([4,3]);
        stroke(c,x(index),0,x(index),height,'#d7e6f4');
        c.setLineDash([]);
      }
      sessions(ctx,bottom,lower.hidden);
      for(const v of new Set([hi,hi/2,0,lo/2,lo])){
        if(v && Math.abs(y(v)-y(0))<16)continue;
        stroke(ctx,left,y(v),right,y(v),v?'#223143':'#75879a');
        ctx.fillStyle='#a5b5c8';
        ctx.fillText(format(v),1,y(v),left-4);
      }
      const leaders=new Set([...ranked.slice(0,2),...ranked.slice(-2)]);
      const strong=l=>focus?focus===l.name:leaders.has(l);
      ctx.lineJoin='round';
      for(const line of [...lines].sort((a,b)=>Number(strong(a))-Number(strong(b)))){
        ctx.globalAlpha=strong(line) ? 1 : focus ? .2 : .48;
        ctx.lineWidth=strong(line)?(focus?2.2:1.9):1.15;
        ctx.strokeStyle=line.color;
        ctx.beginPath();
        let pen=false;
        line.points.forEach((v,i)=>{
          if(!Number.isFinite(v)){pen=false;return}
          if(pen)ctx.lineTo(x(i),y(v));else ctx.moveTo(x(i),y(v));
          pen=true;
        });
        ctx.stroke();
      }
      ctx.lineWidth=ctx.globalAlpha=1;
      labels.forEach((line,i)=>{
        ctx.globalAlpha=strong(line) ? 1 : focus ? .38 : .78;
        stroke(ctx,x(bars.length-1),y(line.points.at(-1)),right+9,rows[i],line.color);
        ctx.fillStyle=line.color;
        ctx.fillText(line.name,right+12,rows[i],w-right-13);
      });
      ctx.globalAlpha=1;
      cross(ctx,bottom);
      if(cursor&&Number.isFinite(selected?.points[index])){
        ctx.fillStyle=selected.color;
        ctx.beginPath();
        ctx.arc(x(index),y(selected.points[index]),4,0,Math.PI*2);
        ctx.fill();
      }
      if(!lower.hidden){
        const {ctx:c,h:height,d}=surface(lower);
        const base=height-22;
        sessions(c,base,true);
        const valid=bar=>bar?.length>=4&&bar.slice(0,4).every(Number.isFinite);
        const quotes=candles.filter(valid);
        const high=Math.max(...quotes.map(b=>b[1])),low=Math.min(...quotes.map(b=>b[2]));
        const price=v=>10+(high-v)/(high-low||1)*(base-18);
        const snap=v=>Math.round(v*d)/d;
        c.fillStyle='#a5b5c8';
        c.fillText(benchmark,4,14,left-6);
        if(quotes.length)for(const v of new Set([high,(high+low)/2,low])){
          stroke(c,left,price(v),right,price(v),'#263547');
          c.fillText(v.toFixed(2),right+6,price(v),w-right-8);
        }
        candles.forEach((bar,i)=>{
          if(!valid(bar))return;
          const [o,h,l,close]=bar,body=snap(Math.max(1,Math.min(16,pitch*.76)));
          c.fillStyle=close>=o?'#26b59e':'#ef6268';
          c.fillRect(snap(x(i)),snap(price(h)),1/d,Math.max(1/d,snap(price(l))-snap(price(h))));
          c.fillRect(snap(x(i)-body/2),snap(price(Math.max(o,close))),body,Math.max(1/d,Math.abs(snap(price(close))-snap(price(o)))));
        });
        cross(c,base);
      }
      const {ctx:r,h:rh}=surface(rail);
      const a=w*range.start/n,b=w*(range.end+1)/n;
      r.fillStyle='#1c2938';
      r.fillRect(0,6,w,rh-12);
      r.fillStyle='#315872';
      r.fillRect(a,6,b-a,rh-12);
      r.fillStyle='#90d8eb';
      for(const edge of [a,b])r.fillRect(clamp(edge-3,0,w-6),3,6,rh-6);
      update(range,bars[index],candles[index],selected,index,locked,focus);
    }
    const pointers=new Map();
    let drag,pinch,timer,wheelSize,wheelTime=-Infinity;
    const fraction=x=>clamp((x-layout.left)/(layout.right-layout.left),0,1);
    function inspect({x,y,canvas}){
      const l=layout;
      const i=clamp(Math.floor((x-l.left)/l.pitch),0,count()-1);
      let nearest,distance=Infinity;
      hover=null;
      if(canvas===top){
        if(x>=l.right){
          hover=l.labels.find((_,j)=>Math.abs(l.rows[j]-y)<=7)?.name;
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
        clearTimeout(timer);
        clear();
        if(pointers.size===2){
          const [a,b]=pointers.values();
          pinch={distance:Math.max(1,Math.abs(a.x-b.x)),size:count(),
            center:range.start+fraction((a.x+b.x)/2)*(count()-1)};
          return;
        }
        drag={...p,...range,size:count()};
        if(canvas===rail){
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
          if(!pointers.size&&canvas!==rail&&e.pointerType==='mouse')inspect(p);
          return;
        }
        pointers.set(e.pointerId,p);
        if(pinch){
          const [a,b]=pointers.values();
          change(zoom(n,pinch.center,fraction((a.x+b.x)/2),pinch.size*pinch.distance/Math.max(1,Math.abs(a.x-b.x))));
          return;
        }
        if(drag.hold)return inspect(p);
        const dx=p.x-drag.x;
        if(!drag.moved&&Math.hypot(dx,p.y-drag.y)<4)return;
        clearTimeout(timer);
        drag.moved=true;
        const {start,end,size,handle}=drag;
        const delta=Math.round(handle?dx*n/canvas.clientWidth:-dx/layout.pitch);
        if(handle==='left')change(preset(n,end,clamp(size-delta,6,end+1)));
        else if(handle==='right')change(bounds(n,start,clamp(size+delta,6,n-start)));
        else change(bounds(n,start+delta,size));
      };
      function release(e){
        if(!pointers.delete(e.pointerId))return;
        clearTimeout(timer);
        if(pinch){
          pinch=null;
          drag={...pointers.values().next().value,...range,size:count(),moved:true};
        }else if(e.type==='pointerup'&&!drag.moved&&!drag.hold&&canvas!==rail){
          select(inspect(point(e)));
        }
        clear();
      }
      canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=release;
      canvas.onpointerleave=()=>{if(!pointers.size)clear()};
      canvas.oncontextmenu=e=>e.preventDefault();
      if(canvas!==rail)canvas.addEventListener('wheel',e=>{
        if(!layout)return;
        e.preventDefault();
        const f=fraction(point(e).x);
        const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?300:1);
        // Accumulate sub-bar trackpad deltas before snapping the visible span.
        if(e.timeStamp-wheelTime>180 || Math.round(wheelSize)!==count())wheelSize=count();
        wheelTime=e.timeStamp;
        wheelSize=clamp(wheelSize*Math.exp(clamp(delta*.0025,-1.5,1.5)),Math.min(n,6),n);
        change(zoom(n,range.start+f*(count()-1),f,wheelSize));
      },{passive:false});
    }
    const observer=new ResizeObserver(()=>root.isConnected?schedule():observer.disconnect());
    observer.observe(root);
    schedule();
    return {select,preview(name){hover=name;schedule()},refresh:clear,
      preset(size){change(preset(n,range.end,size))},
      pane(show){lower.hidden=!show;clear()}};
  }
  return {mount,bounds,preset,zoom,spread};
})();
if(typeof module!=='undefined')module.exports=RadarCanvas;
