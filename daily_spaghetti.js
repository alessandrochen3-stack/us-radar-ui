'use strict';

const Daily = (() => {
  const periods = {'1M':21,'3M':63,'6M':126};
  const bucket = symbol => [...symbol].reduce((sum,c)=>sum+c.charCodeAt(0),0)%8;
  const anchor = date => '/anchor '+date;
  const change = (a,b) => a>0 && b>0 ? b/a-1 : null;

  function loneOutliers(rows,peerGroups,{unconfirmed=false,parked=false}={}){
    const peers=new Map((peerGroups??[]).map((group,i)=>[group.industry,{group,rank:i+1}]));
    const confirmed=[],candidates=[];
    let parkedCount=0;
    for(const row of rows){
      const flagged=row.lone_outlier===true;
      const peer=peers.get(row.industry);
      if(!flagged&&!(
        !row.lone_outlier&&row.idio_vrs>=.75&&(row.rvol>=2||row.ret_1d>=6)&&peer&&
        ((Number.isFinite(peer.group.group_med_vrs)&&peer.group.group_med_vrs<=0)||peer.rank>10)
      ))continue;
      if(row.parked&&!parked){parkedCount++;continue}
      if(flagged)confirmed.push(row);
      else candidates.push({...row,unconfirmed:true,smallPeerGroup:peer.group.group_count<5});
    }
    return {rows:unconfirmed?confirmed.concat(candidates):confirmed,candidateCount:candidates.length,parkedCount};
  }

  function stats(prices,market,start){
    const end=Math.max(20,start);
    const returns=series=>Array.from({length:20},(_,i)=>{
      const j=end-20+i;
      return change(series[j],series[j+1]);
    });
    const asset=returns(prices),spy=returns(market);
    if(!asset.every(Number.isFinite))return {};
    const centered=xs=>{
      const mean=xs.reduce((a,b)=>a+b,0)/xs.length;
      return xs.map(x=>x-mean);
    };
    const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
    const x=centered(asset),y=centered(spy);
    const sigma=Math.sqrt(dot(x,x)/19);
    const beta=spy.every(Number.isFinite)&&dot(y,y)>0 ? dot(x,y)/dot(y,y) : null;
    return {sigma,beta};
  }

  function points(prices,market,start,end,mode,visible=prices.slice(start,end+1)){
    const {sigma,beta}=mode==='Raw'?{}:stats(prices,market,start);
    const scale=sigma*Math.sqrt(Math.max(1,end-start));
    return visible.map((price,i)=>{
      const raw=change(prices[start],price);
      if(raw===null||mode==='Raw')return raw;
      if(!(sigma>0))return null;
      if(mode==='Vol')return raw/scale;
      const spy=change(market[start],market[start+i]);
      return spy===null||!Number.isFinite(beta)?null:(raw-beta*spy)/scale;
    });
  }

  const logReturn=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&a>0&&b>0
    ? Math.log(b/a) : null;

  function rSquared(xs,ys){
    const mean=values=>values.reduce((sum,v)=>sum+v,0)/values.length;
    const mx=mean(xs),my=mean(ys);
    let xx=0,yy=0,xy=0;
    for(let i=0;i<xs.length;i++){
      const x=xs[i]-mx,y=ys[i]-my;
      xx+=x*x;
      yy+=y*y;
      xy+=x*y;
    }
    return xx>0&&yy>0 ? Math.min(1,xy*xy/(xx*yy)) : null;
  }

  function autoBenchmark(series,spy,qqq,dates,start,themes){
    if(themes)return {symbol:'SPY',reason:'Auto SPY · Themes default'};
    const fallback={symbol:'SPY',reason:'Auto SPY · Insufficient aligned history'};
    if(dates[start]<'2026-09-08'||betaMarket(spy,qqq,start)!==qqq)return fallback;
    const group=[],sp=[],qq=[];
    for(let i=start;i>Math.max(0,start-60);i--){
      const s=logReturn(spy[i-1],spy[i]),q=logReturn(qqq[i-1],qqq[i]);
      const members=series.map(({prices})=>logReturn(prices[i-1],prices[i])).filter(Number.isFinite);
      if(s===null||q===null||!members.length)break;
      group.push(members.reduce((sum,r)=>sum+r,0)/members.length);
      sp.push(s);
      qq.push(q);
    }
    if(group.length<20)return fallback;
    const spyR2=rSquared(group,sp),qqqR2=rSquared(group,qq);
    if(spyR2===null||qqqR2===null)return fallback;
    const symbol=qqqR2-spyR2>=.05-1e-12?'QQQ':'SPY';
    const scores=symbol==='QQQ'?[qqqR2,spyR2]:[spyR2,qqqR2];
    return {symbol,reason:'Auto '+symbol+' · R² '+scores.map(r=>r.toFixed(2)).join(' vs ')};
  }

  function jumpProfile(prices,dates,reactions,start,end){
    const history=start<20?[]:prices.slice(start-19,start+1)
      .map((price,i)=>logReturn(prices[start-20+i],price));
    let sigma=0;
    if(history.length===20&&history.every(Number.isFinite)){
      const mean=history.reduce((sum,r)=>sum+r,0)/20;
      sigma=Math.sqrt(history.reduce((sum,r)=>sum+(r-mean)**2,0)/19);
    }
    let sum=0,max=0,pos=0,neg=0,count=0,removed=0,catalyst=false;
    const jumps=[];
    const adjusted=prices.slice(start,end+1).map((price,i)=>{
      const t=start+i, reaction=reactions?.has(dates[t])??false;
      catalyst ||= reaction;
      const r=i>0?logReturn(prices[t-1],price):null;
      const jump=reaction||(r!==null&&sigma>0&&Math.abs(r)>=2.5*sigma);
      jumps.push(jump);
      if(r!==null){
        sum+=r;
        max=Math.max(max,Math.abs(r));
        pos+=Number(r>0);
        neg+=Number(r<0);
        count++;
        if(jump)removed+=r;
      }
      return removed===0||!(price>0)?price:price*Math.exp(-removed);
    });
    const jumpShare=count>=2?max/Math.max(Math.abs(sum),1e-9):null;
    const fipID=count>=2?Math.sign(sum)*(neg-pos)/count:null;
    const badge=catalyst?'PEAD':jumpShare!==null&&jumps.some(Boolean)&&(jumpShare>=.55||fipID>0)?'GAP':null;
    return {jumps,adjusted,jumpShare,fipID,badge};
  }

  function betaMarket(spy,qqq,start){
    // stats needs 20 consecutive returns, including the preceding close.
    const end=Math.max(start,20);
    const window=qqq.slice(end-20,end+1);
    return window.length===21 && window.every(v=>Number.isFinite(v)&&v>0)
      && new Set(window).size>1 ? qqq : spy;
  }

  function extremes(lines,locked){
    if(lines.length<=24)return lines;
    const ranked=lines.filter(l=>Number.isFinite(l.points.at(-1)))
      .sort((a,b)=>b.points.at(-1)-a.points.at(-1));
    const visible=ranked.length<=24?ranked:ranked.slice(0,12).concat(ranked.slice(-12));
    const extra=lines.find(l=>l.name===locked);
    if(extra&&!visible.includes(extra))visible.push(extra);
    return visible;
  }

  let benchmark;
  async function load(names,data,loadExtended){
    const key=data.trade_date+'-'+data.source_commit;
    if(benchmark?.key!==key){
      benchmark={key,request:fetch('./bench_daily.json?t='+encodeURIComponent(key),{cache:'no-store'})
        .then(r=>r.ok?r.json():null)};
    }
    const [feed,...shards]=await Promise.all([benchmark.request,...names.map(loadExtended)]);
    if(feed?.trade_date!==data.trade_date||feed.source_commit!==data.source_commit||
       feed.dates.length!==150||feed.dates.at(-1)!==data.trade_date||feed.spy_ohlc.length!==150)
      throw Error('Benchmark unavailable');
    const series=names.map((name,i)=>{
      const shard=shards[i];
      if(!shard||shard.dates.length!==150||!shard.dates.every((d,j)=>d===feed.dates[j]))
        throw Error('Daily history unavailable');
      const prices=shard.tickers[name]?.c;
      if(prices?.length!==150)throw Error('Missing daily closes');
      return {name,prices};
    });
    return {feed,series};
  }

  function segment(parent,labels,choose){
    const group=document.createElement('div');
    group.className='stock-views';
    for(const label of labels){
      const b=document.createElement('button');
      b.textContent=label;
      b.onclick=()=>choose(label);
      group.append(b);
    }
    parent.append(group);
    return (active,reason)=>{
      for(const b of group.children){
        b.setAttribute('aria-pressed',String(b.textContent===active));
        if(reason)b.title=reason;
      }
    };
  }

  function mount(root,title,rows,data,loadExtended,themes=false){
    const table=document.createElement('div'),tools=document.createElement('div');
    const panel=document.createElement('div'),controls=document.createElement('div');
    table.append(...root.childNodes);
    tools.className='daily-tools';
    panel.hidden=controls.hidden=true;
    root.append(tools,table,panel);
    const label=themes?'Spaghetti':'Chart';
    let pending=false,engine;
    const select=segment(tools,['Table',label],async value=>{
      select(value);
      const show=value===label;
      tools.classList.toggle('chart-mode',show);
      table.hidden=show;
      panel.hidden=controls.hidden=!show;
      if(!show)engine?.resetY();
      if(!show||pending||panel.querySelector('canvas'))return;
      pending=true;
      panel.textContent='Loading daily bars…';
      try{
        const result=await load(rows.map(r=>r.symbol),data,loadExtended);
        if(root.isConnected)engine=plot(panel,controls,title,result,themes,data.catalysts);
      }catch{
        benchmark=null;
        panel.textContent='Daily history unavailable. Select '+label+' to retry.';
      }finally{pending=false}
    });
    select('Table');
    controls.className='daily-controls';
    tools.append(controls);
  }

  function plot(panel,controls,title,{feed,series},themes,catalysts){
    const spy=feed.spy_ohlc.map(c=>c?.[3]);
    const qqq=(feed.qqq_ohlc??[]).map(c=>c?.[3]);
    const giant=!themes&&series.length>24;
    const reactions=new Map();
    for(const {symbol,kind,reaction} of catalysts??[]){
      if(kind!=='PEAD'&&kind!=='8K')continue;
      if(!reactions.has(symbol))reactions.set(symbol,new Set());
      reactions.get(symbol).add(reaction);
    }
    let override,auto;
    const chart=document.createElement('div'),legend=document.createElement('div');
    chart.className='prop-plot';
    legend.className='prop-legend';
    panel.replaceChildren(chart,legend);
    let engine,mode='Raw',pane=true,exGap=false,command,timer,cache;
    const modes=segment(controls,['Raw','Vol','β+Vol'],v=>{if(mode!==v){mode=v;engine.resetY()}});
    const exclude=segment(controls,['Ex-Gap'],()=>{exGap=!exGap;engine.resetY()});
    const zoom=segment(controls,Object.keys(periods),v=>engine.preset(periods[v]));
    const choose=segment(controls,['SPY','QQQ'],v=>{if(override!==v){override=v;engine.resetY()}});
    const candles=segment(controls,['Candles'],()=>{pane=!pane;engine.pane(pane)});
    const fallback=document.createElement('small');
    fallback.textContent='SPY (QQQ '+qqq.filter(Number.isFinite).length+'d)';
    fallback.hidden=true;
    controls.append(fallback);
    let picker;
    if(giant){
      const badge=document.createElement('small');
      badge.textContent='Top/Bot 12 of '+series.length;
      picker=document.createElement('select');
      picker.setAttribute('aria-label','Lock ticker');
      picker.add(new Option('Ticker',''));
      for(const name of series.map(s=>s.name).sort())picker.add(new Option(name,name));
      picker.onchange=()=>engine.select(picker.value||null);
      controls.append(badge,picker);
    }
    const copy=document.createElement('button'),toast=document.createElement('output');
    copy.onclick=async()=>{
      try{await navigator.clipboard.writeText(command);toast.textContent='Copied'}
      catch{toast.textContent='Copy failed'}
      clearTimeout(timer);
      timer=setTimeout(()=>toast.textContent='',1600);
    };
    controls.append(copy,toast);
    for(const {name} of series){
      const b=document.createElement('button');
      b.textContent=name;
      b.dataset.ticker=name;
      const warning=document.createElement('span');
      warning.className='jump-warning';
      warning.hidden=true;
      b.append(warning);
      b.onclick=()=>engine.select(name);
      b.onpointerenter=e=>{if(e.pointerType==='mouse')engine.preview(name)};
      b.onpointerleave=()=>engine.preview(null);
      legend.append(b);
    }
    function model({start,end},locked,hidden){
      if(auto?.start!==start){
        auto={start,...autoBenchmark(series,spy,qqq,feed.dates,start,themes)};
      }
      const symbol=override??auto.symbol;
      const key=[mode,symbol,start,end,locked,exGap,...hidden].join('/');
      if(cache?.key!==key){
        const isQQQ=symbol==='QQQ';
        const market=isQQQ&&mode==='β+Vol'?betaMarket(spy,qqq,start):spy;
        fallback.hidden=!(isQQQ&&mode==='β+Vol'&&market===spy);
        const lines=series.filter(({name})=>!hidden.has(name)).map(({name,prices})=>{
          const {jumps,adjusted,jumpShare,badge}=jumpProfile(prices,feed.dates,reactions.get(name),start,end);
          return {name,jumps,jumpShare,badge,points:points(prices,market,start,end,mode,exGap?adjusted:undefined)};
        });
        cache={key,benchmark:symbol,history:isQQQ?qqq:spy,unit:mode==='Raw'?'%':'σ',
          bars:feed.dates.slice(start,end+1).map((session_date,i)=>({session_date,slot:i%5})),
          candles:(isQQQ?(feed.qqq_ohlc??[]):feed.spy_ohlc).slice(start,end+1),
          lines:giant?extremes(lines,locked):lines};
      }
      return cache;
    }
    function header(line,i){
      if(!line)return [title+' · Daily · '+mode];
      const v=line.points[i];
      const text=!Number.isFinite(v)?'—':mode==='Raw'?(100*v).toFixed(2)+'%':v.toFixed(2)+'σ';
      const share=line.jumpShare===null?'':' '+Math.round(line.jumpShare*100)+'%';
      return [line.name+' · '+cache.bars[i].session_date+' · '+text,line.badge?line.badge+share:null];
    }
    function update({start,end},locked,focus,colors,hidden){
      modes(mode);
      zoom(Object.keys(periods).find(k=>periods[k]===end-start+1));
      choose(cache.benchmark,override?'Manual '+override+' · '+auto.reason:auto.reason);
      exclude(exGap?'Ex-Gap':null);
      candles(pane?'Candles':null);
      if(picker){
        picker.value=locked||'';
        for(const option of picker.options)option.disabled=hidden.has(option.value);
      }
      command=anchor(feed.dates[start]);
      copy.textContent='Copy '+command;
      const ranks=[...colors.keys()];
      const lines=new Map(cache.lines.map(line=>[line.name,line]));
      for(const b of legend.children){
        const name=b.dataset.ticker,color=colors.get(name),line=lines.get(name);
        const warning=b.lastElementChild;
        warning.hidden=!line?.badge;
        warning.textContent=line?.badge??'';
        b.title=line?.badge&&line.jumpShare!==null
          ? line.badge+' · Jump share '+Math.round(line.jumpShare*100)+'%' : line?.badge??'';
        b.hidden=hidden.has(name)||(giant&&!colors.has(name)&&name!==locked);
        b.style.order=colors.has(name)?ranks.indexOf(name):ranks.length;
        b.style.color=name===locked?'#91f5ff':color?.startsWith('#')?color:'#9daac0';
        b.style.opacity=focus&&focus!==name?'.5':'1';
        b.setAttribute('aria-pressed',String(name===locked));
      }
    }
    engine=RadarCanvas.mount(chart,{length:spy.length,history:spy,benchmark:'SPY',
      initial:periods['3M'],minimum:10,model,header,update});
    return engine;
  }
  return {mount,points,bucket,anchor,autoBenchmark,betaMarket,extremes,jumpProfile,loneOutliers};
})();
if(typeof module!=='undefined')module.exports=Daily;
