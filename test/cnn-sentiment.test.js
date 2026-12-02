const assert=require('node:assert/strict'),Cnn=require('../cnn-sentiment');
const time=Date.parse('2026-11-30T21:00:00Z');
const raw=()=>({fear_and_greed:{score:0,rating:'extreme fear',timestamp:new Date(time).toISOString()},fear_and_greed_historical:{data:[{x:time-86400000,y:25},{x:time,y:0}]},put_call_options:{timestamp:time,score:83,rating:'greed',data:[{x:time-86400000,y:.7},{x:time,y:.8}]}});
const normalized=Cnn.normalize(raw());
assert.equal(normalized.fear.value,0,'zero is a real FGI value');
assert.equal(normalized.putCall.value,.8,'the component score must never become the raw ratio');
assert.equal(normalized.putCall.rating,'greed');
assert.equal(Cnn.dateOf(Date.parse('2026-12-01T01:00:00Z')),'2026-11-30','US date differs from UTC date');
assert.equal(Cnn.dateOf(Date.parse('2026-07-01T03:00:00Z')),'2026-06-30','daylight saving uses the named timezone');
const correction={...normalized,fear:{time:time+1000,value:30,rating:'fear'},putCall:{time:time-1000,value:.9,rating:'neutral'}};
const merged=Cnn.merge(normalized,correction);
assert.equal(merged.fear.value,30);assert.equal(merged.putCall.value,.8,'each indicator compares its own source time');
assert.equal(merged.fearHistory.length,2,'intraday updates keep one observation per US date');
assert.equal(Cnn.merge(merged,normalized).fear.value,30,'older backups do not roll current values back');
const cleaned=Cnn.merge({version:1,fearHistory:[{time,value:0},{time:time+1,value:'10'},{time:Date.now()+86400000,value:10},{time,value:null},{time,value:NaN}],putCallHistory:'invalid'});
assert.equal(cleaned.fearHistory.length,1);assert.equal(cleaned.fearHistory[0].value,0);
assert.equal(Cnn.merge(null,{version:2},{version:1}),null);
for(const mutate of [body=>body.put_call_options.data=[],body=>body.fear_and_greed.score=101,body=>body.fear_and_greed.timestamp='bad',body=>body.put_call_options.timestamp=null]){
  const body=raw();mutate(body);assert.throws(()=>Cnn.normalize(body),/不完整/);
}
const long=Cnn.merge({version:1,fearHistory:Array.from({length:450},(_,i)=>({time:time-i*86400000,value:i%101})),putCallHistory:[{time,value:.8},{time:time-2*86400000,value:.9}]});
assert.equal(Cnn.view(long,60).dates.length,60);assert.equal(Cnn.view(long,120).dates.length,120);assert.equal(Cnn.view(long,252).dates.length,365);
assert.equal(Cnn.view(long,60).putCall.at(-2),null,'missing observations stay missing on the common date axis');
assert.equal(Cnn.view(long,60).putCall.at(-1),.8);
console.log('PASS: raw CNN ratios, zero scores, ET/DST dates, daily corrections, independent timestamps, valid backups and aligned ranges');
