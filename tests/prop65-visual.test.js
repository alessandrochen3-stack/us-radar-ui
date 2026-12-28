const test=require('node:test');
const assert=require('node:assert/strict');
const {rank,badges,spread,ticks}=require('../radar_canvas.js');
const lines=Array.from({length:16},(_,i)=>({name:String(i),points:[i,15-i]}));

test('viewport endpoints determine both gradients and muted middle',()=>{
  const sorted=rank([...lines].reverse());
  assert.deepEqual(sorted.map(l=>l.color),[
    '#00e676','#26a69a','#4dd0e1','#80cbc4','#a5d6a7',
    ...Array(6).fill('rgba(155, 168, 188, 0.25)'),
    '#ffab91','#ef9a9a','#ff8a65','#ff7043','#ff5252'
  ]);
  assert.equal(rank(lines.map(l=>({...l,points:l.points.slice(0,1)})))[0].name,'15');
  assert.equal(rank([{points:[1,null]}]).length,0);
});
test('nice ticks avoid fractional noise and handle flat ranges',()=>{
  assert.deepEqual(ticks(-4.06,4.06,200),[-4,-2,0,2,4]);
  assert.deepEqual(ticks(626,678,120),[640,660]);
  assert.deepEqual(ticks(-.31,.31,280),[-.3,-.2,-.1,0,.1,.2,.3]);
  assert.deepEqual(ticks(0,0,200),[0]);
});
test('mobile caps both tails, reserves focus, and spreads crowded pills',()=>{
  const sorted=rank(lines);
  assert.deepEqual(badges(sorted,10).map(l=>+l.name),[0,1,2,3,4,11,12,13,14,15]);
  for(const size of [6,10,16]){
    const visible=badges(sorted,size,'8');
    assert.equal(visible.length,size);
    assert.ok(visible.some(l=>l.name==='8'));
    for(const edge of [34,360]){
      const rows=spread(visible.map(()=>edge),34,360,21);
      assert.ok(rows[0]>=34&&rows.at(-1)<=360);
      assert.ok(rows.every((y,i)=>!i||y-rows[i-1]>=21));
    }
  }
});

test('PROP offers only Raw, Vol and β+Vol',()=>{
  const source=require('node:fs').readFileSync(require.resolve('../prop65.js'),'utf8');
  assert.match(source,/mode:\['Raw','Vol','β\+Vol'\]/);
  assert.doesNotMatch(source,/'Beta'/);
  const {normalized}=require('../prop65.js');
  const row={sigma_1d:Math.sqrt(6),beta_qqq:2};
  assert.equal(normalized(5,2,row,'Raw'),5);
  assert.equal(normalized(5,2,row,'Vol'),5);
  assert.equal(normalized(5,2,row,'β+Vol'),1);
});

test('65m scales Vol and beta residuals by one viewport horizon',()=>{
  const {viewport}=require('../prop65.js');
  const bars=Array.from({length:32},(_,slot)=>({slot}));
  const feed={bars,qqq_ohlc:bars.map((_,i)=>[100,0,0,100+i]),symbols:{}};
  for(const k of [3,4])feed.symbols[k]={open:[],close:bars.map((_,i)=>100+k*i),
    sigma_1d:Math.sqrt(6)*.01,beta_qqq:2};
  for(const mode of ['Vol','β+Vol']){
    const {lines}=viewport(feed,0,31,false,mode);
    for(let i=1;i<=31;i++){
      const expected=(mode==='Vol'?3:1)*i/Math.sqrt(31);
      assert.ok(Math.abs(lines[0].points[i]-expected)<1e-10);
      assert.ok(lines[1].points[i]>lines[0].points[i]);
    }
  }
});

test('splitter clamps and defaults invalid storage',()=>{
  const {paneRatio}=require('../radar_canvas.js');
  assert.deepEqual([-.1,.4,.9,NaN].map(paneRatio),[.2,.4,.6,.32]);
});

function drawCandles(width,count,dpr){
  const {readFileSync}=require('node:fs');
  const {runInNewContext}=require('node:vm');
  const calls=[];
  let draw;
  const element=()=>({
    clientWidth:width,clientHeight:240,style:{},children:[],
    append(...children){this.children.push(...children)},
    insertBefore(child){this.children.push(child)},
    setAttribute(){},addEventListener(){},
    getContext(){
      const log=[];
      calls.push(log);
      return new Proxy({},{
        get:(ctx,key)=>ctx[key]??((...args)=>{
          if(key==='measureText')return {width:String(args[0]).length*7};
          log.push({key,args,ink:ctx.fillStyle});
        })
      });
    }
  });
  const module={};
  runInNewContext(readFileSync(require.resolve('../radar_canvas.js'),'utf8'),{
    module,document:{createElement:element},devicePixelRatio:dpr,
    ResizeObserver:class {observe(){}},
    requestAnimationFrame:callback=>{draw=callback;return 1}
  });
  const bars=Array.from({length:count},(_,slot)=>({slot,session_date:'2026-12-24'}));
  const candles=bars.map(()=>[105,120,100,105]);
  module.exports.mount(element(),{length:count,initial:count,benchmark:'QQQ',history:[105],
    model:()=>({bars,candles,lines:[],unit:'%'}),header:()=>['QQQ'],update(){}});
  draw();
  return calls;
}

test('stacked plots share the right boundary and price ticks sit entirely in the gutter',()=>{
  for(const [width,dpr] of [[390,1],[440,3],[1440,1],[2560,1]]){
    const [top,lower]=drawCandles(width,30,dpr);
    const plot=log=>{
      const [left,,width]=log.find(({key})=>key==='rect').args;
      return {left,width};
    };
    assert.deepEqual(plot(top),plot(lower));
    const {left,width:plotWidth}=plot(lower),right=left+plotWidth;
    const bodies=lower.filter(({key,ink})=>key==='fillRect'&&ink==='#26a69a');
    const ticks=lower.filter(({key,ink})=>key==='fillRect'&&ink==='#10141edd');
    assert.ok(ticks.length>0);
    assert.ok(bodies.every(({args:[x,,w]})=>x+w<=right));
    assert.ok(ticks.every(({args:[x,,w]})=>x>right&&x+w<=width));
  }
});

test('candle width follows slot pitch, quiet bars stay visible, and wick extremes have 7% padding',()=>{
  const candleRects=log=>log.filter(({key,ink})=>key==='fillRect'&&ink==='#26a69a').map(({args})=>args);
  const [,wide]=drawCandles(1440,30,1);
  const [wick,body]=candleRects(wide);
  assert.equal(wick[2],1);
  assert.equal(body[3],1);
  assert.ok(body[2]>16);
  assert.ok(Math.abs(body[2]-.72*(1440-61-5)/30)<1e-10);
  const plotTop=34,plotBottom=240-24;
  const pad=(plotBottom-plotTop)*.07/1.14;
  assert.ok(Math.abs(wick[1]-plotTop-pad)<=.5);
  assert.ok(Math.abs(plotBottom-wick[1]-wick[3]-pad)<=.5);
  const [,dense]=drawCandles(390,300,3);
  assert.ok(candleRects(dense)[1][2]>=1.5);
});
