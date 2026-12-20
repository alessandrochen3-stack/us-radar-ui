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
    return prices.slice(start,end+1).map((price,i)=>{
      const raw=change(prices[start],price);
      if(raw===null||mode==='Raw')return raw;
      if(!(sigma>0))return null;
      if(mode==='Vol')return raw/sigma;
      const spy=change(market[start],market[start+i]);
      return spy===null||!Number.isFinite(beta)?null:(raw-beta*spy)/sigma;
    });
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
        if(root.isConnected)plot(panel,controls,title,result);
      }catch{
        benchmark=null;
        panel.textContent='Daily history unavailable. Select '+label+' to retry.';
      }finally{pending=false}
    });
    select('Table');
    controls.className='daily-controls';
    tools.append(controls);
  }

  function plot(panel,controls,title,{feed,series}){
    const market=feed.spy_ohlc.map(c=>c?.[3]);
    const chart=document.createElement('div'),legend=document.createElement('div');
    chart.className='prop-plot';
    legend.className='prop-legend';
    panel.replaceChildren(chart,legend);
    let engine,mode='Raw',pane=true,command,timer,cache;
    const modes=segment(controls,['Raw','Vol','β+Vol'],v=>{mode=v;engine.refresh()});
    const zoom=segment(controls,Object.keys(periods),v=>engine.preset(periods[v]));
    const spy=segment(controls,['SPY'],()=>{pane=!pane;engine.pane(pane)});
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
    function model({start,end}){
      const key=[mode,start,end].join('/');
      if(cache?.key!==key){
        cache={key,unit:mode==='Raw'?'%':'σ',
          bars:feed.dates.slice(start,end+1).map((session_date,i)=>({session_date,slot:i%5})),
          candles:feed.spy_ohlc.slice(start,end+1),
          lines:series.map(({name,prices})=>({name,points:points(prices,market,start,end,mode)}))};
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
      spy(pane?'SPY':null);
      command=anchor(feed.dates[start]);
      copy.textContent='Copy '+command;
      const ranks=[...colors.keys()];
      for(const b of legend.children){
        const name=b.textContent,color=colors.get(name);
        b.style.order=colors.has(name)?ranks.indexOf(name):ranks.length;
        b.style.color=name===locked?'#91f5ff':color?.startsWith('#')?color:'#9daac0';
        b.style.opacity=focus&&focus!==name?'.5':'1';
        b.setAttribute('aria-pressed',String(name===locked));
      }
    }
    engine=RadarCanvas.mount(chart,{length:market.length,history:market,benchmark:'SPY',
      initial:periods['3M'],minimum:10,model,header,update});
  }
  return {mount,points,bucket,anchor};
})();
if(typeof module!=='undefined')module.exports=Daily;
