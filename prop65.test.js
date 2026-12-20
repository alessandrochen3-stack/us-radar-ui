const {test}=require('node:test');
const assert=require('node:assert/strict');
const {cumulative,normalized,viewport}=require('./prop65.js');
const bars=[{slot:5,session_date:'a'},{slot:0,session_date:'b'},{slot:1,session_date:'b',is_partial:true}];
const row={open:[95,200,220],close:[100,220,242],beta_qqq:2,sigma_1d:Math.sqrt(6)*.01};
const feed={bars,qqq_ohlc:bars.map(()=>[10,11,9,10]),symbols:{X:row}};
const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-10);
test('RTH strips gap and compounds open to close',()=>{
  const v=cumulative(bars,row.open,row.close,true);
  near(v[0],0);near(v[1],.1);near(v[2],.21);
});
test('Total retains gap',()=>near(cumulative(bars,row.open,row.close,false)[2],1.42));
test('four modes scale daily volatility once',()=>{
  for(const [mode,expected] of Object.entries({Raw:.06,Beta:.02,Vol:6,'β+Vol':2}))
    near(normalized(.06,.02,row,mode),expected);
});
test('viewport resets anchor, keeping first RTH opening step',()=>{
  near(viewport(feed,2,false,'Raw').lines[0].points[1],.1);
  near(viewport(feed,2,true,'Raw').lines[0].points[0],.1);
  near(viewport(feed,1,true,'Raw').lines[0].points[0],0);
});
test('missing quotes and factors stay missing, partial bars remain visible',()=>{
  assert.deepEqual(cumulative(bars,row.open,[100,null,242],true),[0,null,null]);
  assert.equal(normalized(.01,null,row,'Beta'),null);
  assert.equal(normalized(.01,.02,{sigma_1d:0},'Vol'),null);
  const view=viewport(feed,3,true,'Raw');
  assert.equal(view.bars[2].is_partial,true);
  near(view.lines[0].points[2],.21);
});
