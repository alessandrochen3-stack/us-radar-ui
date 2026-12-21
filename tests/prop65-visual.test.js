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
