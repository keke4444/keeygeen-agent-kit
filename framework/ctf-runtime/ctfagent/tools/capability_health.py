"""Time- and target-scoped capability health directory for KeeYGeeN."""
from __future__ import annotations
from pathlib import Path
from typing import Any
import json, os, threading, time

_LOCK = threading.RLock()

class CapabilityHealthDirectory:
    def __init__(self, path: str | Path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)

    def _load(self) -> dict[str, Any]:
        try:
            v=json.loads(self.path.read_text(encoding='utf-8'))
            return v if isinstance(v,dict) else {'version':1,'entries':{}}
        except (OSError,ValueError):
            return {'version':1,'entries':{}}

    def _save(self,data:dict[str,Any])->None:
        tmp=self.path.with_suffix(self.path.suffix+'.tmp')
        tmp.write_text(json.dumps(data,ensure_ascii=False,indent=2,default=str)+'\n',encoding='utf-8')
        os.replace(tmp,self.path)

    @staticmethod
    def key(provider:str,capability:str,scope:str)->str:
        return f'{provider}::{capability}::{scope or "global"}'

    def record(self,*,provider:str,capability:str,scope:str='global',state:str,
               reason:str='',ttl_s:int=300,operation_id:str='',metrics:dict[str,Any]|None=None)->dict[str,Any]:
        now=time.time(); state=state if state in ('healthy','degraded','unavailable','unknown') else 'unknown'
        key=self.key(provider,capability,scope)
        with _LOCK:
            data=self._load(); entries=data.setdefault('entries',{}); old=entries.get(key,{})
            failures=int(old.get('consecutive_failures') or 0)
            failures=0 if state=='healthy' else failures+1
            item={'provider':provider,'capability':capability,'scope':scope or 'global',
                  'state':state,'reason':str(reason)[:500],'checked_at':now,
                  'expires_at':now+max(1,int(ttl_s)),'operation_id':operation_id,
                  'consecutive_failures':failures,'metrics':metrics or {}}
            entries[key]=item; self._save(data); return item

    def get(self,provider:str,capability:str,scope:str='global')->dict[str,Any]:
        now=time.time(); data=self._load(); entries=data.get('entries',{})
        for sc in ((scope or 'global'),'global'):
            item=dict(entries.get(self.key(provider,capability,sc),{}))
            if not item: continue
            item['expired']=float(item.get('expires_at') or 0)<=now
            if item['expired']: item['effective_state']='unknown'
            else: item['effective_state']=item.get('state','unknown')
            return item
        return {'provider':provider,'capability':capability,'scope':scope or 'global',
                'state':'unknown','effective_state':'unknown','expired':True,'reason':'never_checked'}

    def usable(self,provider:str,capability:str,scope:str='global')->tuple[bool,dict[str,Any]]:
        item=self.get(provider,capability,scope)
        return item.get('effective_state')!='unavailable',item

    def snapshot(self,scope:str='',include_expired:bool=False)->dict[str,Any]:
        now=time.time(); items=[]
        for item0 in self._load().get('entries',{}).values():
            item=dict(item0); item['expired']=float(item.get('expires_at') or 0)<=now
            item['effective_state']='unknown' if item['expired'] else item.get('state','unknown')
            if scope and item.get('scope') not in (scope,'global'): continue
            if item['expired'] and not include_expired: continue
            items.append(item)
        items.sort(key=lambda x:(x.get('scope')!='global',x.get('provider',''),x.get('capability','')))
        return {'checked_at':now,'scope':scope or 'all','count':len(items),'entries':items}

class DSHBudgetLedger:
    DEFAULTS={'max_tokens':160000,'reserve_tokens':15000,'max_tool_calls':24,
              'reserve_tool_calls':2,'max_seconds':1800,'reserve_seconds':120}
    def __init__(self,path:str|Path):
        self.path=Path(path); self.path.parent.mkdir(parents=True,exist_ok=True)
    def _load(self):
        try:
            d=json.loads(self.path.read_text(encoding='utf-8'))
            return d if isinstance(d,dict) else {}
        except (OSError,ValueError): return {}
    def _save(self,d):
        tmp=self.path.with_suffix('.tmp'); tmp.write_text(json.dumps(d,ensure_ascii=False,indent=2)+'\n',encoding='utf-8'); os.replace(tmp,self.path)
    def snapshot(self)->dict[str,Any]:
        with _LOCK:
            d=self._load(); limits={k:int(os.getenv('DSH_'+k.upper(),v)) for k,v in self.DEFAULTS.items()}
            used=d.get('used') or {'tokens':0,'tool_calls':0,'seconds':0.0,'operations':0}
            remaining={'tokens':max(0,limits['max_tokens']-int(used.get('tokens',0))),
                       'tool_calls':max(0,limits['max_tool_calls']-int(used.get('tool_calls',0))),
                       'seconds':max(0.0,limits['max_seconds']-float(used.get('seconds',0)))}
            return {'limits':limits,'used':used,'remaining':remaining,'history':d.get('history',[])[-20:]}
    def allocate(self,*,tokens:int|None,calls:int|None,seconds:int|None)->dict[str,Any]:
        snap=self.snapshot(); l=snap['limits']; r=snap['remaining']
        available={'tokens':max(0,r['tokens']-l['reserve_tokens']),
                   'tool_calls':max(0,r['tool_calls']-l['reserve_tool_calls']),
                   'seconds':max(0,r['seconds']-l['reserve_seconds'])}
        req={'tokens':int(tokens or min(40000,available['tokens'])),
             'tool_calls':int(calls or min(6,available['tool_calls'])),
             'seconds':int(seconds or min(600,available['seconds']))}
        ok=all(req[k]>0 and req[k]<=available[k] for k in req)
        return {'ok':ok,'requested':req,'available_after_reserve':available,'snapshot':snap,
                'reason':'' if ok else 'dsh_budget_exhausted_or_request_exceeds_available'}
    def commit(self,operation_id:str,usage:dict[str,Any],state:str)->dict[str,Any]:
        with _LOCK:
            d=self._load(); used=d.setdefault('used',{'tokens':0,'tool_calls':0,'seconds':0.0,'operations':0})
            used['tokens']=int(used.get('tokens',0))+int(usage.get('total_tokens',0))
            used['tool_calls']=int(used.get('tool_calls',0))+int(usage.get('tool_calls',0))
            used['seconds']=round(float(used.get('seconds',0))+float(usage.get('duration_s',0)),3)
            used['operations']=int(used.get('operations',0))+1
            d.setdefault('history',[]).append({'operation_id':operation_id,'state':state,'usage':usage,'at':time.time()})
            d['history']=d['history'][-100:]; self._save(d); return self.snapshot()
