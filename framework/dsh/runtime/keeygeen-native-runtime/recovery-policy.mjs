/** Classify terminal failures without treating a permanent 4xx as a network outage. */
export function recoveryKind(reason={}) {
  if(reason.kind==='aborted'&&reason.reason?.kind==='user')return 'user-stop';
  if(reason.kind!=='error')return 'retry';
  const error=reason.error||{},code=String(error.code||'');
  const detail=code+' '+String(error.message||'');
  if(/AUTH|billing|insufficient.?balance|quota.?exceeded|\b40[123]\b/i.test(detail))return 'billing';
  if(/prompt_too_long|context.{0,30}(limit|exceed)|encrypted.{0,40}(verif|decrypt)|invalid_request|HTTP_40[045679]|\b(400|404|405|422)\b/i.test(detail))return 'blocked';
  return 'retry';
}

/** Periodic recovery must neither overlap itself nor run again after disposal. */
export function startRecoveryMonitor({recover,delayMs=6000,intervalMs=60000,onError=console.error}) {
  let stopped=false,running=false;
  const poll=async()=>{
    if(stopped||running)return;
    running=true;
    try{await recover();}catch(error){onError(error);}finally{running=false;}
  };
  const initial=setTimeout(()=>{void poll();},delayMs);
  const interval=setInterval(()=>{void poll();},intervalMs);
  initial.unref?.();interval.unref?.();
  return()=>{stopped=true;clearTimeout(initial);clearInterval(interval);};
}
