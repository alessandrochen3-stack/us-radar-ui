const test=require('node:test');
const assert=require('node:assert/strict');
const {points,bucket,anchor}=require('../daily_spaghetti.js');
const prices=scale=>Array.from({length:150},(_,i)=>i%2?100+scale:100);
const spy=prices(1),asset=prices(2);
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-10, a+' != '+b);

test('Raw rebases to the left close and preserves gaps',()=>{
  assert.deepEqual(points([8,10,null,15],[],1,3,'Raw'),[0,null,.5]);
  assert.deepEqual(points([null,10],[],0,1,'Raw'),[null,null]);
});
test('Vol uses sample sigma of 20 returns with early clamp',()=>{
  const sigma=(.02+2/102)*Math.sqrt(5/19);
  for(const start of [0,20,42]){
    const p=points(asset,spy,start,start+3,'Vol');
    assert.equal(p[0],0);
    close(p[1],.02/(sigma*Math.sqrt(3)));
  }
});
test('β+Vol uses frozen trailing beta against SPY without future prices',()=>{
  const a=asset.slice();
  a[43]=107;
  const sigma=(.02+2/102)*Math.sqrt(5/19);
  const beta=(.02+2/102)/(.01+1/101);
  const p=points(a,spy,42,45,'β+Vol');
  assert.equal(p[0],0);
  close(p[1],(.07-beta*.01)/(sigma*Math.sqrt(3)));
  assert.equal(points(a,Array(150).fill(100),42,45,'β+Vol')[1],null);
  a[40]=null;
  assert.equal(points(a,spy,42,45,'Vol')[1],null);
});
test('bucket agrees with exporter and anchor uses full ISO date',()=>{
  assert.equal(bucket('SPY'),4);
  assert.equal(bucket('QQQ'),3);
  assert.equal(anchor('2026-09-22'),'/anchor 2026-09-22');
});

test('31-bar normalization preserves the curve and scales both endpoints',()=>{
  const sigma=(.02+2/102)*Math.sqrt(5/19);
  const a=asset.slice();
  for(let i=1;i<=31;i++)a[42+i]=100+i;
  const p=points(a,spy,42,73,'Vol');
  for(let i=1;i<=31;i++){
    close(p[i],i/100/(sigma*Math.sqrt(31)));
    assert.ok(p[i]>p[i-1]);
  }
});

test('QQQ defaults and beta history before and after August 10',()=>{
  const {defaultBenchmark,betaMarket}=require('../daily_spaghetti.js');
  assert.equal(defaultBenchmark('SOFTWARE - Infrastructure'),'QQQ');
  assert.equal(defaultBenchmark('Semiconductors',true),'SPY');
  assert.equal(defaultBenchmark('Banks'),'SPY');
  const qqq=spy.map((v,i)=>i<57?null:v); // First close on 2026-08-10
  for(const start of [23,56,57,76])assert.equal(betaMarket(spy,qqq,start),spy);
  assert.equal(betaMarket(spy,qqq,77),qqq);
  qqq[70]=null;
  assert.equal(betaMarket(spy,qqq,77),spy);
});

test('giant groups keep both tails by final value and one optional lock',()=>{
  const {extremes}=require('../daily_spaghetti.js');
  const lines=Array.from({length:39},(_,i)=>({name:String(i),points:[-i,i]}));
  const expected=[...lines.slice(-12).reverse(),...lines.slice(0,12).reverse()];
  assert.deepEqual(extremes(lines),expected);
  assert.deepEqual(extremes(lines,'38'),expected);
  assert.deepEqual(extremes(lines,'20'),[...expected,lines[20]]);
  assert.deepEqual(extremes(lines.slice(0,24)),lines.slice(0,24));
});
