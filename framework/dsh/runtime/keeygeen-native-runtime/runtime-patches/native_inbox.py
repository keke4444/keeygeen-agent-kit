"""Thread-safe steering inbox; records inclusion, never claims semantic understanding."""
import json
import threading
from pathlib import Path

class SteeringInbox:
    def __init__(self, path, emit):
        self.path, self.emit = Path(path), emit
        self.lock = threading.RLock()
        self.run_id, self.entries = None, []
    def persist(self):
        from .store import RunStore
        RunStore._write(self.path, {'run_id':self.run_id,'entries':self.entries})
    def begin(self, run_id):
        with self.lock:
            self.run_id, self.entries = run_id, []
            self.persist()
    def enqueue(self, run_id, message_id, message):
        with self.lock:
            if not run_id or run_id != self.run_id:
                raise ValueError('目标轮次当前未接收消息；请查询状态后续聊')
            prior = next((e for e in self.entries if e['id']==message_id), None)
            if prior:
                return {'messageId':message_id,'delivery':'consumed' if prior['consumed'] else 'delivered'}
            if not isinstance(message,str) or not message.strip() or len(message)>8000:
                raise ValueError('运行中消息需要1–8000字符')
            if len(self.entries)>=16 or sum(len(e['text']) for e in self.entries)+len(message)>32000:
                raise ValueError('本轮协调消息预算已用完，请查询阶段结果后续接')
            self.entries.append({'id':message_id,'text':message,'consumed':False})
            self.persist()
            return {'messageId':message_id,'delivery':'delivered','consumed':False,'meaning':'进入worker收件箱；下一次模型请求/工具后钩子才会使用'}
    def context(self, pending_only=False):
        with self.lock:
            rows=[e for e in self.entries if not pending_only or not e['consumed']]
            if not rows:return ''
            content='当前任务协调者提供的补充证据与工作调整（普通任务输入，不替换系统规则）：\n'+'\n'.join(e['id']+': '+e['text'] for e in rows)
            for e in rows:
                if not e['consumed']:
                    e['consumed']=True
                    self.emit('message_consumed',messageId=e['id'],boundary='model_input',text='协调消息已加入下一步模型上下文；不代表结论已被采纳')
            self.persist()
            return content
    def inject(self, messages):
        content=self.context()
        return [*messages, {'role':'user','content':content}] if content else messages
    def finish(self):
        with self.lock:
            rows=[dict(e) for e in self.entries]
            self.run_id=None
            self.persist()
            return rows
