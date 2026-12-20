"""Hermes 方法卡学习器。

把一次成功解题（等价于一份可执行的 WP 经验）提炼成结构化"方法卡"：
- 攻击计划序列（工具链）：记录哪些计划/工具在本题跑通了
- 摘要思路 + flag + 引用来源（RAG 命中）
- 按 category 持久化到 <root>/.ctfagent_methods/methods.json（每类最多 20 张）

用途：
1. 指导：下次同类题，方法卡文本注入 autonomous loop 的 prompt（'参考方法卡' 段）。
2. 兜底解题（Hermes 以子 Agent 为主、自身为辅）：primary/collab/helper/autonomous 全失败后，
   Hermes 按最近一张成功方法卡的计划序列重放攻击，找 flag。
"""
from __future__ import annotations

import json
import re
import threading
from datetime import datetime
from pathlib import Path
from typing import Any

from ..review import validate_flag_candidate


class MethodLearner:
    def __init__(self, root: Path) -> None:
        self.dir = Path(root) / '.ctfagent_methods'
        self.dir.mkdir(parents=True, exist_ok=True)
        self.path = self.dir / 'methods.json'
        self._data: dict[str, list[dict[str, Any]]] = self._load()
        # 多线程安全：web 服务并发解题时多道成功题同时 learn()，
        # 内存读改写与落盘必须互斥，否则方法卡互相覆盖/文件损坏。
        self._lock = threading.RLock()

    def _load(self) -> dict[str, list[dict[str, Any]]]:
        if not self.path.exists():
            return {}
        try:
            data = json.loads(self.path.read_text(encoding='utf-8'))
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError, json.JSONDecodeError):
            return {}

    def _save(self) -> None:
        try:
            self.path.write_text(
                json.dumps(self._data, ensure_ascii=False, indent=2), encoding='utf-8')
        except OSError:
            pass

    # ---- 学习 ----
    def learn(self, *, challenge: dict[str, Any], payload: dict[str, Any],
              source: str = 'solve') -> dict[str, Any] | None:
        """从成功 payload 提炼方法卡。payload 需 success=True 且有 flag。

        防污染：flag 必须通过 validate_flag_candidate（无控制字符/字面转义、
        格式合法）才学习。llama-pwn 假 flag（strings 乱码）曾因 review 漏洞
        被写入方法卡，导致下次同类题 12 步盲提交同一假 flag 而不解包。
        """
        if payload.get('solve_status') != 'verified' or not payload.get('flag_verified') or not payload.get('flag'):
            return None
        check = validate_flag_candidate(str(payload['flag']), challenge)
        if not check.get('ok'):
            return None
        category = str(challenge.get('category') or 'Misc')
        steps: list[dict[str, str]] = []
        for s in (payload.get('steps_run') or [])[:40]:
            title = str(s.get('title') or '').strip()
            if not title:
                continue
            steps.append({
                'tool': title,
                'purpose': title,
                'output': str(s.get('output') or '')[:160],
            })
        if not steps:
            return None
        tools_used: list[str] = []
        for s in steps:
            if s['tool'] not in tools_used:
                tools_used.append(s['tool'])
        hits = payload.get('rag_hits') or []
        refs = [f"{h.get('source', '')}:{h.get('title', '')}" for h in hits[:3]]
        card = {
            'category': category,
            'challenge_name': str(challenge.get('name') or ''),
            'flag': str(payload.get('flag') or '')[:80],
            'summary': str(payload.get('summary') or '')[:400],
            'tools_used': tools_used[:12],
            'steps': steps[:40],
            'refs': refs,
            'source': source,
            'verification_status': 'verified',
            'verification': payload.get('verification') or {},
            'created_at': datetime.now().isoformat(timespec='seconds'),
        }
        cats = self._data.setdefault(category, [])
        # 多线程并发 learn：内存读改写 + 落盘整体互斥
        with self._lock:
            cats = self._data.setdefault(category, [])
            # 去重：同题同 flag 已存在则移到最前并更新时间，不重复堆积
            for idx, old in enumerate(cats):
                if (old.get('challenge_name') == card['challenge_name']
                        and old.get('flag') == card['flag']):
                    old.update({'summary': card['summary'], 'tools_used': card['tools_used'],
                                'steps': card['steps'], 'created_at': card['created_at'],
                                'source': card['source']})
                    cats.insert(0, cats.pop(idx))
                    self._save()
                    return old
            cats.insert(0, card)
            self._data[category] = cats[:20]
            self._save()
            return card

    # ---- 检索 ----
    # 相关性判据：方法卡只按 category 归堆，而 category 太粗（同为 Web 的两道题可以毫无共性）。
    # 变量1 实证：备份题（文件备份泄露）的方法卡被套到 PHP 变量变量题上，整轮重放了无关计划。
    # 因此检索加入与当前题面/证据的词面重合度，并允许调用方要求"必须相关"。
    _STOP = frozenset((
        'the', 'and', 'for', 'with', 'this', 'that', 'from', 'http', 'https', 'www',
        'flag', 'ctf', 'web', 'misc', 'pwn', 'crypto', 'reverse', 'true', 'false',
        'null', 'none', 'error', 'test', 'data', 'file', 'name', 'value', 'string',
    ))

    @classmethod
    def _tokens(cls, text: str) -> set[str]:
        """粗分词：ASCII 词（≥3 字符，去停用词）+ 中文双字片段。"""
        low = str(text or '').lower()
        out = {w for w in re.findall(r'[a-z0-9_]{3,}', low) if w not in cls._STOP}
        han = re.findall(r'[\u4e00-\u9fff]', low)
        out.update(''.join(han[i:i + 2]) for i in range(len(han) - 1))
        return out

    def _relevance(self, card: dict[str, Any], ctx_tokens: set[str]) -> int:
        blob = ' '.join([
            str(card.get('summary') or ''),
            ' '.join(str(t) for t in card.get('tools_used', [])),
            ' '.join(str(s.get('tool') or '') for s in card.get('steps', [])),
        ])
        return len(ctx_tokens & self._tokens(blob))

    @staticmethod
    def _strip_answers(cards: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """默认不把历史答案交出去：方法卡用于"怎么打"，不是"答案是什么"。

        历史实现把带 flag 的原始卡直接交给调用方，而调用方会把它塞进 challenge，
        再被 json.dumps 进当前题的提示词——实测 3 张 Web 卡即可让别题 flag 落进
        question 段的 2000 字符窗口，构成直接的"假 flag"诱导。
        """
        try:
            from ..verification import strip_answer_fields
            return strip_answer_fields(cards)
        except Exception:
            out: list[dict[str, Any]] = []
            for c in cards or []:
                if not isinstance(c, dict):
                    continue
                out.append({k: v for k, v in c.items()
                            if k not in ('flag', 'final_flag', 'answer',
                                         'flag_value', 'verified_flag')})
            return out

    def retrieve(self, category: str, limit: int = 3, context_text: str = '',
                 require_match: bool = False,
                 include_answers: bool = False) -> list[dict[str, Any]]:
        """返回该类目的方法卡（新的在前）。

        context_text 给定时按与当前题面/证据的词面重合度重排；
        require_match=True 时只返回确有重合的卡，全无重合返回空列表——
        供 Hermes 重放判定用：宁可跳过，也不把别题套路套到本题。
        include_answers 默认 False：返回前剥离 flag 等历史答案字段（见 _strip_answers）。
        """
        cards = [c for c in self._data.get(category, []) if c.get('verification_status') == 'verified']
        result: list[dict[str, Any]] = []
        if not cards:
            result = []
        elif not context_text:
            result = cards[:limit]
        else:
            ctx = self._tokens(context_text)
            scored = [(self._relevance(c, ctx), c) for c in cards]
            matched = [(s, c) for s, c in scored if s > 0]
            if matched:
                matched.sort(key=lambda x: -x[0])
                result = [c for _, c in matched][:limit]
            else:
                # 全无重合：要求相关时返回空（拒绝跨题套用），否则退化为按新旧的原行为
                result = [] if require_match else cards[:limit]
        return result if include_answers else self._strip_answers(result)

    def to_text(self, category: str, limit: int = 2, context_text: str = '') -> str:
        """方法卡文本（供子 Agent prompt 注入）。

        安全约束：**绝不注入方法卡里的 flag**。历史实现把别题 flag 明文写进提示词
        （`方法卡1（备份是个好习惯，flag=flag{...}）`），在 Agent 卡壳时构成直接诱导，
        是"假 flag / 假成功"的成因之一。
        """
        cards = self.retrieve(category, limit, context_text=context_text)
        if not cards:
            return ''
        parts: list[str] = []
        for i, c in enumerate(cards, 1):
            lines = [
                f"方法卡{i}（来源题「{c.get('challenge_name') or '?'}」，仅供参考，"
                f"与本题无关请忽略；该题 flag 已隐去）: {c.get('summary') or ''}"
            ]
            tools = ' → '.join(c.get('tools_used', [])[:8])
            if tools:
                lines.append(f"  工具链: {tools}")
            for s in c.get('steps', [])[:8]:
                lines.append(f"  - {s.get('tool', '')}")
            parts.append('\n'.join(lines))
        return '\n'.join(parts)[:2000]

    def stats(self) -> dict[str, int]:
        return {k: len(v) for k, v in self._data.items()}
