"""Summarize raw learning materials into agent-readable CTF knowledge."""
from __future__ import annotations

from typing import Any
import json
import re

from .content_router import guess_category
from .schemas import LearningRecord


class LearningSummarizer:
    def __init__(self, llm=None):
        self.llm = llm

    def summarize(self, item: dict[str, Any]) -> LearningRecord:
        text = item.get('text', '') or ''
        category = item.get('metadata', {}).get('category') or guess_category(text, item.get('source_uri', ''))
        if item.get('content_type') == 'solve_result':
            return self._summarize_solve_result(item, category)
        if self.llm and self.llm.available():
            llm_record = self._llm_summarize(item, category)
            if llm_record:
                return llm_record
        return self._heuristic_summarize(item, category)

    def _llm_summarize(self, item: dict[str, Any], category: str) -> LearningRecord | None:
        prompt = (
            '你是 KeeYGeeN 的 RAG 学习 Agent。请把输入材料总结成 CTF Agent 可执行知识。\n'
            '不要只复述原文，要提炼题型指纹、攻击链、工具序列、成功条件、失败提醒和 review 规则。\n'
            '严格输出 JSON，字段：kind, category, title, summary, summary_for_agent, fingerprints, attack_chain, tool_sequence, success_conditions, failure_modes, review_rules, evidence。\n\n'
            f'来源: {item.get("source_uri", "")}\n内容类型: {item.get("content_type", "")}\n材料:\n{(item.get("text", "") or "")[:10000]}'
        )
        try:
            rep = self.llm.chat(prompt, json_mode=True)
            data = json.loads(rep.text)
        except Exception:
            return None
        return LearningRecord.new(
            kind=data.get('kind') or 'ctf_pattern',
            source=item.get('source', 'unknown'),
            source_uri=item.get('source_uri', ''),
            category=data.get('category') or category,
            title=data.get('title') or item.get('title', ''),
            summary=data.get('summary', ''),
            summary_for_agent=data.get('summary_for_agent', ''),
            fingerprints=list(data.get('fingerprints', []) or []),
            attack_chain=list(data.get('attack_chain', []) or []),
            tool_sequence=list(data.get('tool_sequence', []) or []),
            success_conditions=list(data.get('success_conditions', []) or []),
            failure_modes=list(data.get('failure_modes', []) or []),
            review_rules=list(data.get('review_rules', []) or []),
            evidence=list(data.get('evidence', []) or [])[:10],
            raw_excerpt=(item.get('text', '') or '')[:3000],
            metadata={'content_type': item.get('content_type', ''), **(item.get('metadata') or {})},
        )

    def _heuristic_summarize(self, item: dict[str, Any], category: str) -> LearningRecord:
        text = item.get('text', '') or ''
        low = text.lower()
        fingerprints = []
        tools = []
        chain = []
        if 'qr' in low or 'qrcode' in low:
            fingerprints.append('qr')
            tools.append('qr_decode')
            chain.append('qr_decode')
        if 'http' in low or 'cookie' in low:
            fingerprints.append('http')
            tools.append('http_recon')
        if 'base64' in low or 'hex' in low or '%' in text:
            fingerprints.append('encoded_text')
            tools.append('base_decode')
            chain.append('base_decode')
        if 'pcap' in low or 'wireshark' in low:
            fingerprints.append('pcap')
            tools.append('strings')
        if 'rsa' in low:
            fingerprints.append('rsa')
            chain.append('rsa_attack')
        if re.search(r'flag\{|ctf\{', low):
            chain.append('flag_extract')
        summary = self._first_sentences(text)
        return LearningRecord.new(
            kind='ctf_pattern',
            source=item.get('source', 'unknown'),
            source_uri=item.get('source_uri', ''),
            category=category,
            title=item.get('title', '') or item.get('source_uri', ''),
            summary=summary,
            summary_for_agent=self._agent_summary(category, fingerprints, chain, tools, summary),
            fingerprints=sorted(set(fingerprints)),
            attack_chain=chain,
            tool_sequence=sorted(set(tools)),
            success_conditions=['工具输出中出现符合题面格式的 flag，并通过 review 校验'],
            failure_modes=['不要把中间 token/key/password 直接当 final flag；候选不符合格式时继续剥层'],
            review_rules=['Guess 不允许直接升级为 final_flag，必须有工具输出证据'],
            evidence=[line.strip() for line in text.splitlines() if line.strip()][:8],
            raw_excerpt=text[:3000],
            metadata={'content_type': item.get('content_type', ''), **(item.get('metadata') or {})},
        )

    def _summarize_solve_result(self, item: dict[str, Any], category: str) -> LearningRecord:
        try:
            data = json.loads(item.get('text', '{}'))
        except Exception:
            data = {}
        challenge = data.get('challenge', {}) or {}
        payload = data.get('payload', {}) or {}
        steps = payload.get('steps_run', []) or []
        tools = [s.get('title', '') for s in steps if s.get('title')]
        success = bool(payload.get('success'))
        diagnosis = payload.get('diagnosis', {}) or {}
        kind = 'success_pattern' if success else 'failure_pattern'
        failure_modes = [] if success else [diagnosis.get('why_failed') or payload.get('summary') or '自动解题未得到 flag']
        return LearningRecord.new(
            kind=kind,
            source='solve_result',
            source_uri=item.get('source_uri', challenge.get('name', 'solve_result')),
            category=challenge.get('category', category),
            title=challenge.get('name', item.get('title', '')),
            summary=payload.get('summary', ''),
            summary_for_agent=self._solve_agent_summary(challenge, payload, tools, diagnosis),
            fingerprints=[challenge.get('category', category), challenge.get('name', '')],
            attack_chain=tools[:20],
            tool_sequence=tools[:30],
            success_conditions=[f'final_flag={payload.get("flag", "")}'] if success else [],
            failure_modes=failure_modes,
            review_rules=['候选 flag 必须通过 validate_flag_candidate；失败经验下次应优先避免重复同一路径'],
            evidence=[str(s.get('output', ''))[:300] for s in steps[:8]],
            raw_excerpt=item.get('text', '')[:3000],
            metadata={'success': success, 'diagnosis': diagnosis, **(item.get('metadata') or {})},
        )

    def _solve_agent_summary(self, challenge: dict[str, Any], payload: dict[str, Any], tools: list[str], diagnosis: dict[str, Any]) -> str:
        if payload.get('success'):
            return f"{challenge.get('category','')} 题 {challenge.get('name','')} 已成功。优先复用工具序列：{' -> '.join(tools[:8])}。flag 提取方式来自工具输出并通过 review。"
        return f"{challenge.get('category','')} 题 {challenge.get('name','')} 失败。失败原因：{diagnosis.get('why_failed') or payload.get('summary','未知')}。下次避免重复：{' -> '.join(tools[:8])}。"

    def _first_sentences(self, text: str, limit: int = 300) -> str:
        compact = ' '.join((text or '').split())
        return compact[:limit]

    def _agent_summary(self, category: str, fingerprints: list[str], chain: list[str], tools: list[str], summary: str) -> str:
        return f"{category} 知识：指纹={','.join(fingerprints) or 'unknown'}；建议链路={ ' -> '.join(chain) or '先做指纹和线索提取' }；优先工具={','.join(tools) or 'inspect_file,strings'}。摘要：{summary[:180]}"
