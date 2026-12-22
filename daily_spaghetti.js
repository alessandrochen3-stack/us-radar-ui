'use strict';

const Daily = (() => {
  const periods = {'1M':21,'3M':63,'6M':126};
  const bucket = (symbol,count=8) => [...symbol].reduce((sum,c)=>sum+c.charCodeAt(0),0)%count;
  const intradayReturns=typeof module==='undefined'?cumulative:require('./prop65.js').cumulative;
  const intradayRequests=new Map();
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

  function parse65Index(index){
    const symbols=index?.symbols,groups=index?.groups65;
    if(index?.version==null||typeof index.updated_utc!=='string'||
       index.hot_sessions==null||index.archive_months==null||
       !symbols||typeof symbols!=='object'||Array.isArray(symbols)||!Array.isArray(groups)||
       !Object.values(symbols).every(row=>['PERP','CASH'].includes(row?.src)&&
         Number.isInteger(row.shard)&&row.shard>=0&&row.shard<4)||
       !groups.every(g=>typeof g?.name==='string'&&typeof g.kind==='string'&&
         [g.count,g.perp,g.cash].every(n=>Number.isInteger(n)&&n>=0)&&
         Array.isArray(g.members)&&g.members.every(symbol=>typeof symbol==='string')))return null;
    return index;
  }

  let indexRequest;
  function load65Index(){
    indexRequest??=fetch('./hist65/index.json?t='+Date.now(),{cache:'no-store'})
      .then(response=>response.ok?response.json():null)
      .then(parse65Index).catch(()=>null);
    return indexRequest;
  }

  function coverage65(rows,total,index){
    const covered=rows.filter(row=>Object.hasOwn(index.symbols,row.symbol)).length;
    return covered?covered+'/'+total+' · 65m':'';
  }

  function dense65(index,rows,query='',theme=''){
    const daily=new Map(rows.map(row=>[row.symbol,row]));
    return index.groups65.filter(group=>group.count>=5).map(group=>({
      ...group,
      rows:group.members.filter(symbol=>Object.hasOwn(index.symbols,symbol)&&
        symbol.includes(query)&&(!theme||daily.get(symbol)?.theme===theme))
        .map(symbol=>daily.get(symbol)??{symbol})
    })).filter(group=>group.rows.length);
  }

  function fetch65(path){
    if(!intradayRequests.has(path)){
      const request=fetch(path,{cache:'no-store'}).then(response=>{
        if(!response.ok)throw Error('65m history unavailable');
        return response.json();
      }).catch(error=>{
        intradayRequests.delete(path);
        throw error;
      });
      intradayRequests.set(path,request);
    }
    return intradayRequests.get(path);
  }

  function align65(symbols,feed,shards,shardFor){
    const series=[];
    for(const name of symbols){
      const shard=shards.get(shardFor(name)),row=shard?.tickers?.[name];
      if(!row)continue;
      const indexes=shard.indexes;
      const align=values=>feed.ts.map(ts=>values?.[indexes.get(ts)]??null);
      const close=align(row.c);
      if(close.some(value=>value>0)){
        const {src,gap_pct,sigma_1d,beta_spy,beta_qqq}=row;
        series.push({name,close,open:align(row.o),src,gap_pct,sigma_1d,beta_spy,beta_qqq});
      }
    }
    return series;
  }

  async function load65(names,symbols){
    const shardFor=name=>symbols?.[name]?.shard??bucket(name,4);
    const buckets=[...new Set(names.map(shardFor))];
    const [feed,...shards]=await Promise.all([
      fetch65('./bench_65m.json'),...buckets.map(id=>fetch65('./hist65/'+id+'.json'))
    ]);
    if(!feed.ts?.length||feed.dates?.length!==feed.ts.length||!feed.spy||!feed.qqq)
      throw Error('65m benchmark unavailable');
    const byBucket=new Map(shards.map((shard,i)=>[buckets[i],{
      tickers:shard.tickers,indexes:new Map(shard.ts.map((ts,i)=>[ts,i]))
    }]));
    return {feed,series:align65(names,feed,byBucket,shardFor)};
  }

  function viewport65(bars,candles,series,{start,end},rth,mode,symbol){
    const window=bars.slice(start,end+1),quotes=candles.slice(start,end+1);
    const horizon=Math.sqrt(Math.max(1,end-start)/6);
    const markets=new Map();
    const lines=series.map(row=>{
      const close=row.close.slice(start,end+1),first=close.findIndex(value=>value>0);
      if(first<0)return {...row,points:close.map(()=>null)};
      const usable=window.slice(first),quotesFromFirst=quotes.slice(first);
      const returns=intradayReturns(usable,row.open.slice(start+first,end+1),close.slice(first),rth);
      if(mode==='β+Vol'&&!markets.has(first)){
        markets.set(first,intradayReturns(usable,quotesFromFirst.map(c=>c?.[0]),quotesFromFirst.map(c=>c?.[3]),rth));
      }
      const beta=symbol==='QQQ'?row.beta_qqq:row.beta_spy;
      const points=returns.map((value,i)=>{
        if(!Number.isFinite(value)||mode==='Raw')return value;
        if(!(row.sigma_1d>0))return null;
        if(mode==='β+Vol'){
          const market=markets.get(first)[i];
          if(!Number.isFinite(market)||!Number.isFinite(beta))return null;
          value-=beta*market;
        }
        return value/(row.sigma_1d*horizon);
      });
      return {...row,points:Array(first).fill(null).concat(points)};
    });
    return {bars:window,candles:quotes,lines};
  }

  const gap65=row=>Number.isFinite(row.gap_pct)
    ? 'Gap '+(row.gap_pct>0?'+':'')+row.gap_pct.toFixed(1)+'%' : '';
  const intradayTime=new Intl.DateTimeFormat('en-GB',{
    timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
  });

  function plot65(panel,controls,title,{feed,series},fit){
    const chart=document.createElement('div'),legend=document.createElement('div');
    chart.className='prop-plot';
    legend.className='prop-legend';
    panel.replaceChildren(chart,legend);
    const bars=feed.ts.map((ts,i)=>{
      const time=intradayTime.format(ts*1000),session_date=feed.dates[i];
      const [hour,minute]=time.split(':').map(Number);
      return {ts:session_date+' '+time,session_date,slot:Math.floor((hour*60+minute-570)/65)};
    });
    const quotes=Object.fromEntries(['SPY','QQQ'].map(symbol=>{
      const {o,h,l,c}=feed[symbol.toLowerCase()];
      return [symbol,bars.map((_,i)=>[o[i],h[i],l[i],c[i]])];
    }));
    const history=Object.fromEntries(Object.entries(quotes).map(([name,values])=>[name,values.map(c=>c[3])]));
    const presets={'3D':18,'5D':30,'10D':60,'15D':90};
    let engine,view,key,symbol=fit.symbol,rth=true,mode='β+Vol',manual=false;
    const returns=segment(controls,['RTH-Only','Total'],value=>{rth=value==='RTH-Only';engine.resetY()});
    const modes=segment(controls,['Raw','Vol','β+Vol'],value=>{mode=value;engine.resetY()});
    const zoom=segment(controls,Object.keys(presets),value=>engine.preset(presets[value]));
    const choose=segment(controls,['SPY','QQQ'],value=>{symbol=value;manual=true;engine.resetY()});

    for(const row of series){
      const button=document.createElement('button'),source=document.createElement('span');
      button.dataset.ticker=row.name;
      source.className='jump-warning';
      source.textContent=row.src??'';
      source.hidden=!row.src;
      const gap=gap65(row);
      button.append(row.name,source,...(gap?[' · '+gap]:[]));
      button.onclick=()=>engine.select(row.name);
      button.onpointerenter=e=>{if(e.pointerType==='mouse')engine.preview(row.name)};
      button.onpointerleave=()=>engine.preview(null);
      legend.append(button);
    }

    function model(range,locked,hidden){
      const next=[range.start,range.end,rth,mode,symbol,locked,...hidden].join('/');
      if(next!==key){
        const result=viewport65(bars,quotes[symbol],series.filter(row=>!hidden.has(row.name)),range,rth,mode,symbol);
        view={...result,lines:extremes(result.lines,locked),benchmark:symbol,
          history:history[symbol],unit:mode==='Raw'?'%':'σ'};
        key=next;
      }
      return view;
    }
    function header(line,i){
      if(!line)return [title+' · 65m · '+(rth?'RTH-Only':'Total')];
      const p=line.points[i],value=!Number.isFinite(p)?'—'
        : mode==='Raw'?(p*100).toFixed(2)+'%':p.toFixed(2)+'σ';
      return [[line.name,value,gap65(line)].filter(Boolean).join(' · '),line.src];
    }
    function update({start,end},locked,focus,colors,hidden){
      const count=end-start+1;
      returns(rth?'RTH-Only':'Total');
      modes(mode);
      zoom(Object.keys(presets).find(p=>Math.min(presets[p],bars.length)===count));
      choose(symbol,(manual?'Manual '+symbol+' · ':'')+fit.reason);
      const ranks=[...colors.keys()];
      const shown=new Set(view.lines.map(row=>row.name));
      for(const button of legend.children){
        const name=button.dataset.ticker,color=colors.get(name);
        button.hidden=hidden.has(name)||!shown.has(name);
        button.title=button.textContent+(count<3?' · N<3 open-vol':'');
        button.style.order=colors.has(name)?ranks.indexOf(name):ranks.length;
        button.style.color=name===locked?'#91f5ff':color?.startsWith('#')?color:'#9daac0';
        button.style.opacity=focus&&focus!==name?'.5':'1';
        button.setAttribute('aria-pressed',String(name===locked));
      }
    }
    engine=RadarCanvas.mount(chart,{length:bars.length,model,update,header,
      history:history[symbol],benchmark:symbol,minimum:2});
    return engine;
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

  function mount(root,title,rows,data,loadExtended,themes=false,symbols65=null){
    const table=document.createElement('div'),tools=document.createElement('div');
    const panel=document.createElement('div'),controls=document.createElement('div');
    table.append(...root.childNodes);
    tools.className='daily-tools';
    panel.hidden=controls.hidden=true;
    root.append(tools,table,panel);
    const label=themes?'Spaghetti':'Chart';
    const names=rows.map(r=>r.symbol);
    const intraday=document.createElement('div'),intradayControls=document.createElement('div');
    intraday.hidden=intradayControls.hidden=true;
    intradayControls.className='daily-controls';
    let show=false,resolution=symbols65?'65m':'Daily',dailyRequest,dailyEngine,intradayPending,intradayEngine;
    let selectResolution,coverage,button65;
    function views(){
      const daily=resolution==='Daily';
      panel.hidden=controls.hidden=!show||!daily;
      intraday.hidden=intradayControls.hidden=!show||daily;
      selectResolution?.(resolution);
    }
    function loadDaily(){
      dailyRequest??=load(names,data,loadExtended).catch(error=>{
        benchmark=null;
        dailyRequest=null;
        throw error;
      });
      return dailyRequest;
    }
    const select=segment(tools,['Table',label],async value=>{
      select(value);
      show=value===label;
      tools.classList.toggle('chart-mode',show);
      if(resolutionGroup)resolutionGroup.hidden=!show;
      if(coverage)coverage.hidden=!show||!coverage.textContent;
      views();
      if(!show){dailyEngine?.resetY();intradayEngine?.resetY();return}
      if(resolution==='65m'){await loadIntraday();return}
      await showDaily();
    });
    async function showDaily(){
      if(dailyEngine)return;
      panel.textContent='Loading daily bars…';
      try{
        const result=await loadDaily();
        if(root.isConnected&&!dailyEngine)dailyEngine=plot(panel,controls,title,result,themes,data.catalysts);
      }catch{
        panel.textContent='Daily history unavailable. Select '+label+' to retry.';
      }
    }
    select('Table');
    let resolutionGroup;
    if(!themes){
      root.append(intraday);
      selectResolution=segment(tools,['Daily','65m'],value=>{
        if(!show)return;
        if(resolution!==value){
          dailyEngine?.resetY();
          intradayEngine?.resetY();
        }
        resolution=value;
        views();
        if(value==='65m')return loadIntraday();
        return showDaily();
      });
      resolutionGroup=tools.lastElementChild;
      resolutionGroup.classList.add('daily-resolution');
      resolutionGroup.hidden=true;
      button65=resolutionGroup.lastElementChild;
      coverage=document.createElement('small');
      coverage.className='intraday-coverage';
      coverage.hidden=true;
      tools.append(coverage);
      selectResolution(resolution);
    }
    async function loadIntraday(){
      if(intradayEngine||intradayPending)return;
      intraday.textContent='Loading 65m bars…';
      intradayPending=true;
      try{
        const [result,daily]=await Promise.all([load65(names,symbols65),symbols65?null:loadDaily().catch(()=>null)]);
        if(!root.isConnected)return;
        coverage.textContent='65m · '+result.series.length+'/'+names.length;
        coverage.hidden=!show;
        if(!result.series.length){
          button65.disabled=true;
          button65.title='No 65m coverage';
          coverage.title=button65.title;
          resolution='Daily';
          views();
          if(show)return showDaily();
          return;
        }
        const fit=dailyEngine?.benchmarkFit() ?? (daily
          ? autoBenchmark(daily.series,daily.feed.spy_ohlc.map(c=>c?.[3]),(daily.feed.qqq_ohlc??[]).map(c=>c?.[3]),
            daily.feed.dates,Math.max(0,daily.feed.dates.length-periods['3M']),false)
          : {symbol:'SPY',reason:'Auto SPY · Insufficient aligned history'});
        intradayEngine=plot65(intraday,intradayControls,title,result,fit);
      }catch{
        intraday.textContent='65m history unavailable. Select 65m to retry.';
      }finally{intradayPending=false}
    }
    controls.className='daily-controls';
    tools.append(controls,intradayControls);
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
    return {...engine,benchmarkFit:()=>auto};
  }
  return {mount,points,bucket,anchor,autoBenchmark,betaMarket,extremes,jumpProfile,loneOutliers,load65Index,parse65Index,coverage65,dense65,load65,viewport65,gap65};
})();
if(typeof module!=='undefined')module.exports=Daily;
