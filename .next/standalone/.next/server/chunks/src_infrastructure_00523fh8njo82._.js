module.exports=[448743,e=>{"use strict";e.i(666680),e.s(["f",0,{now:()=>new Date}])},354913,e=>{"use strict";e.i(333591);var t=e.i(428998),n=e.i(842512),l=e.i(369861),r=e.i(25253),i=e.i(782425),a=e.i(448743);let c=null;function o(){return c||(c=new t.f("integration-inbound",{connection:(0,l.G)()})),c}let s={count:1e3,age:3600};async function d(e){let t=o();await t.add("member-create",e,{jobId:e.jobId,attempts:3,backoff:{type:"exponential",delay:2e3},removeOnComplete:{count:500,age:3600},removeOnFail:s})}async function u(e,t){let n=o();await n.add("welcome-send",t,{jobId:e,attempts:3,backoff:{type:"exponential",delay:5e3},removeOnComplete:{count:500,age:3600},removeOnFail:{count:1e3,age:604800}})}let h=null,m=null,f=null;e.s(["t",0,d,"V",0,u,"u",0,function(){return f||(f=new i.u({getDepth:async()=>{let e=o(),[t,n]=await Promise.all([e.getWaitingCount(),e.getDelayedCount()]);return t+n}},a.f,(0,i.K)())),f},"n",0,function(){return m||((h=new n.Redis((0,l.G)())).on("error",e=>{console.error("[IntegrationInboundQueue] rate-limiter Redis error:",e.message)}),h.connect().catch(e=>{console.error("[IntegrationInboundQueue] rate-limiter warm-up connect failed:",e.message)}),m=new r.f(h)),m}])},25253,782425,e=>{"use strict";let t=`
local key = KEYS[1]
local rate_per_min = tonumber(ARGV[1])
local burst = tonumber(ARGV[2])
local now = tonumber(ARGV[3])

local data = redis.call('HMGET', key, 'tokens', 'ts')
local tokens = tonumber(data[1])
local ts = tonumber(data[2])

if tokens == nil then
  tokens = burst
  ts = now
end

local elapsed_min = math.max(0, now - ts) / 60000.0
local refilled = math.min(burst, tokens + elapsed_min * rate_per_min)

local allowed = 0
local remaining = 0
local retry_after = 0

if refilled >= 1 then
  allowed = 1
  refilled = refilled - 1
  remaining = math.floor(refilled)
else
  local deficit = 1 - refilled
  retry_after = math.ceil((deficit / rate_per_min) * 60)
  if retry_after < 1 then retry_after = 1 end
end

redis.call('HMSET', key, 'tokens', tostring(refilled), 'ts', tostring(now))
redis.call('EXPIRE', key, 120)

return {allowed, remaining, retry_after}
`,n=`
local key = KEYS[1]
local limit = tonumber(ARGV[1])
local window_sec = tonumber(ARGV[2])

local count = redis.call('INCR', key)
if count == 1 then
  redis.call('EXPIRE', key, window_sec)
end

local allowed = 1
if count > limit then
  allowed = 0
end

return {allowed, count}
`;e.s(["f",0,class{redis;constructor(e){this.redis=e}async takeToken(e,n){let[l,r,i]=await this.redis.eval(t,1,e,n.ratePerMin,n.burst,Date.now());return{allowed:1===l,remaining:r,retryAfterSec:i}}async incrWindow(e,t,l){let[r,i]=await this.redis.eval(n,1,e,t,l);return{allowed:1===r,count:i}}async incr(e){return this.redis.incr(e)}async decr(e){return this.redis.decr(e)}async get(e){let t=await this.redis.get(e);return null===t?0:Number(t)}async set(e,t){await this.redis.set(e,t)}}],25253),e.s(["u",0,class{source;clock;ceiling;cachedDepth;cachedAtMs;constructor(e,t,n){this.source=e,this.clock=t,this.ceiling=n,this.cachedDepth=null,this.cachedAtMs=-1/0}async check(){let e=this.clock.now().getTime();return(null===this.cachedDepth||e-this.cachedAtMs>=1e3)&&(this.cachedDepth=await this.source.getDepth(),this.cachedAtMs=e),{exceeded:this.cachedDepth>=this.ceiling,depth:this.cachedDepth}}},"K",0,function(){let e=process.env.INT001_GLOBAL_QUEUE_CEILING;if(!e)return 5e3;let t=Number(e);return Number.isFinite(t)&&t>0?t:5e3}],782425)}];

//# sourceMappingURL=src_infrastructure_00523fh8njo82._.js.map