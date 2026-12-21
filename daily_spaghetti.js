'use strict';

const Daily = (() => {
  const periods = {'1M':21,'3M':63,'6M':126};
  const bucket = symbol => [...symbol].reduce((sum,c)=>sum+c.charCodeAt(0),0)%8;
  const anchor = date => '/anchor '+date;
  const change = (a,b) => a>0 && b>0 ? b/a-1 : null;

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

  function points(prices,market,start,end,mode){
    const {sigma,beta}=mode==='Raw'?{}:stats(prices,market,start);
    const scale=sigma*Math.sqrt(Math.max(1,end-start));
    return prices.slice(start,end+1).map((price,i)=>{
      const raw=change(prices[start],price);
      if(raw===null||mode==='Raw')return raw;
      if(!(sigma>0))return null;
      if(mode==='Vol')return raw/scale;
      const spy=change(market[start],market[start+i]);
      return spy===null||!Number.isFinite(beta)?null:(raw-beta*spy)/scale;
    });
  }

  function defaultBenchmark(title,themes=false){
    return !themes && /semiconductor|software|internet|cloud|cyber|electronic|computer|communication|interactive|biotech|information tech/i.test(title)?'QQQ':'SPY';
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
    return active=>{
      for(const b of group.children)b.setAttribute('aria-pressed',String(b.textContent===active));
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
    let pending=false;
    const select=segment(tools,['Table',label],async value=>{
      select(value);
      const show=value===label;
      tools.classList.toggle('chart-mode',show);
      table.hidden=show;
      panel.hidden=controls.hidden=!show;
      if(!show||pending||panel.querySelector('canvas'))return;
      pending=true;
      panel.textContent='Loading daily bars…';
      try{
        const result=await load(rows.map(r=>r.symbol),data,loadExtended);
        if(root.isConnected)plot(panel,controls,title,result,themes);
      }catch{
        benchmark=null;
        panel.textContent='Daily history unavailable. Select '+label+' to retry.';
      }finally{pending=false}
    });
    select('Table');
    controls.className='daily-controls';
    tools.append(controls);
  }

  function plot(panel,controls,title,{feed,series},themes){
    const spy=feed.spy_ohlc.map(c=>c?.[3]);
    const qqq=(feed.qqq_ohlc??[]).map(c=>c?.[3]);
    const giant=!themes&&series.length>24;
    let symbol=defaultBenchmark(title,themes);
    const chart=document.createElement('div'),legend=document.createElement('div');
    chart.className='prop-plot';
    legend.className='prop-legend';
    panel.replaceChildren(chart,legend);
    let engine,mode='Raw',pane=true,command,timer,cache;
    const modes=segment(controls,['Raw','Vol','β+Vol'],v=>{mode=v;engine.refresh()});
    const zoom=segment(controls,Object.keys(periods),v=>engine.preset(periods[v]));
    const choose=segment(controls,['SPY','QQQ'],v=>{symbol=v;engine.refresh()});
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
      b.onclick=()=>engine.select(name);
      b.onpointerenter=e=>{if(e.pointerType==='mouse')engine.preview(name)};
      b.onpointerleave=()=>engine.preview(null);
      legend.append(b);
    }
    function model({start,end},locked){
      const key=[mode,symbol,start,end,locked].join('/');
      if(cache?.key!==key){
        const isQQQ=symbol==='QQQ';
        const market=isQQQ&&mode==='β+Vol'?betaMarket(spy,qqq,start):spy;
        fallback.hidden=!(isQQQ&&mode==='β+Vol'&&market===spy);
        const lines=series.map(({name,prices})=>({name,points:points(prices,market,start,end,mode)}));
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
      return [line.name+' · '+cache.bars[i].session_date+' · '+text];
    }
    function update({start,end},locked,focus,colors){
      modes(mode);
      zoom(Object.keys(periods).find(k=>periods[k]===end-start+1));
      choose(symbol);
      candles(pane?'Candles':null);
      if(picker)picker.value=locked||'';
      command=anchor(feed.dates[start]);
      copy.textContent='Copy '+command;
      const ranks=[...colors.keys()];
      for(const b of legend.children){
        const name=b.textContent,color=colors.get(name);
        b.hidden=giant&&!colors.has(name)&&name!==locked;
        b.style.order=colors.has(name)?ranks.indexOf(name):ranks.length;
        b.style.color=name===locked?'#91f5ff':color?.startsWith('#')?color:'#9daac0';
        b.style.opacity=focus&&focus!==name?'.5':'1';
        b.setAttribute('aria-pressed',String(name===locked));
      }
    }
    engine=RadarCanvas.mount(chart,{length:spy.length,history:spy,benchmark:symbol,
      initial:periods['3M'],minimum:10,model,header,update});
  }
  return {mount,points,bucket,anchor,defaultBenchmark,betaMarket,extremes};
})();
if(typeof module!=='undefined')module.exports=Daily;
