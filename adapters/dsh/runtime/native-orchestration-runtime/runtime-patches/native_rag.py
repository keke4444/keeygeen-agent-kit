"""Persistent, offline CPU embeddings for the native PentestAgent RAG engine."""
from functools import lru_cache
import hashlib
import json
import os
from pathlib import Path
import sys
import threading

ROOT = Path(os.environ.get('KEEYGEEN_NATIVE_ROOT', Path.home() / '.dsh' / 'keeygeen-native'))
DEPS = ROOT / 'deps' / 'pa-rag-v1'
MODEL = ROOT / 'models' / 'all-MiniLM-L6-v2'
_LOCK = threading.Lock()
SUPPORTED = ('.md', '.txt', '.json')
CACHE_VERSION = b'keeygeen-rag-v2'

def enable():
    # Preserve the Agent's installed dependency precedence. The sidecar only
    # supplies missing packages; pin its hub version to match the Agent too.
    if str(DEPS) not in sys.path:
        sys.path.append(str(DEPS))
    os.environ.setdefault('TOKENIZERS_PARALLELISM', 'false')
    os.environ.setdefault('HF_HUB_DISABLE_IMPLICIT_TOKEN', '1')
    import pentestagent.knowledge.embeddings as embeddings
    embeddings.get_embeddings_local = encode

@lru_cache(maxsize=1)
def encoder():
    from sentence_transformers import SentenceTransformer
    import torch
    torch.set_num_threads(2)
    if not (MODEL / 'config.json').exists():
        raise RuntimeError('本地 RAG 模型尚未安装：' + str(MODEL))
    return SentenceTransformer(str(MODEL), device='cpu', local_files_only=True, trust_remote_code=False)

def encode(texts, model='all-MiniLM-L6-v2'):
    import numpy as np
    with _LOCK:
        vectors = np.asarray(encoder().encode(texts, show_progress_bar=False, batch_size=32), dtype=np.float32)
    if vectors.ndim != 2 or len(vectors) != len(texts) or not np.isfinite(vectors).all():
        raise RuntimeError('RAG 嵌入向量格式无效')
    return vectors

def knowledge_files(directory):
    if not directory.is_dir():
        return []
    return sorted(p for p in directory.rglob('*') if p.is_file() and p.suffix in SUPPORTED)

def resolve_sources(workspace, bundled):
    for directory, label in ((Path(workspace) / 'knowledge', '工作区知识库'),
                             (ROOT / 'knowledge', '共享知识库'),
                             (Path(bundled), '内置知识库')):
        files = knowledge_files(directory)
        if files:
            return directory, files, label
    raise RuntimeError('没有可索引的知识文件；请在工作区 knowledge 或 ' + str(ROOT / 'knowledge') + ' 放入 .md、.txt 或 .json 文件')

def restore_cache(engine, info, vectors, document_class):
    import numpy as np
    rows = json.loads(info.read_text(encoding='utf-8'))
    arr = np.load(vectors, allow_pickle=False)
    if (not isinstance(rows, list) or not rows or arr.ndim != 2 or len(rows) != len(arr)
            or arr.shape[1] == 0 or not np.issubdtype(arr.dtype, np.floating)
            or not np.isfinite(arr).all() or np.any(np.linalg.norm(arr, axis=1) == 0)):
        raise ValueError('RAG cache vectors invalid')
    if any(not isinstance(row, dict) or not isinstance(row.get('content'), str)
           or not isinstance(row.get('source'), str) for row in rows):
        raise ValueError('RAG cache documents invalid')
    documents = [document_class(**row, embedding=arr[i]) for i, row in enumerate(rows)]
    engine.documents, engine.embeddings = documents, arr
    engine._indexed = True
    engine._source_files = {row['source'] for row in rows}

def prepare(workspace, event):
    enable()
    import fcntl
    import numpy as np
    import pentestagent
    from pentestagent.knowledge.rag import RAGEngine, Document
    sources, files, label = resolve_sources(workspace, Path(pentestagent.__file__).parent / 'knowledge' / 'sources')
    digest = hashlib.sha256(CACHE_VERSION)
    digest.update(str(sources.resolve()).encode())
    for name in ('config.json', 'model-manifest.json'):
        model_file = MODEL / name
        if model_file.is_file():
            digest.update(name.encode()); digest.update(model_file.read_bytes())
    for p in files:
        digest.update(str(p.relative_to(sources)).encode()); digest.update(p.read_bytes())
    cache = ROOT / 'rag-cache' / digest.hexdigest()
    cache.mkdir(parents=True, exist_ok=True, mode=0o700)
    engine = RAGEngine(knowledge_path=sources, use_local_embeddings=True)
    with (cache / 'build.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        info, vectors = cache / 'documents.json', cache / 'vectors.npy'
        loaded = False
        if info.is_file() and vectors.is_file():
            try:
                restore_cache(engine, info, vectors, Document)
                loaded = True
            except (ValueError, OSError, KeyError, TypeError, EOFError):
                event('notice', text='RAG 持久索引损坏，正在从知识文件重建')
        if not loaded:
            event('notice', text='RAG 正在建立本地向量索引…')
            engine.index(force=True)
            if not engine.documents or engine.embeddings is None:
                raise RuntimeError('RAG 知识库没有可索引内容：' + str(sources))
            with (cache / 'vectors.tmp').open('wb') as stream:
                np.save(stream, engine.embeddings, allow_pickle=False)
            (cache / 'vectors.tmp').chmod(0o600); (cache / 'vectors.tmp').replace(vectors)
            rows = [{'content': d.content, 'source': d.source, 'metadata': d.metadata, 'doc_id': d.doc_id} for d in engine.documents]
            (cache / 'documents.tmp').write_text(json.dumps(rows, ensure_ascii=False), encoding='utf-8')
            (cache / 'documents.tmp').chmod(0o600); (cache / 'documents.tmp').replace(info)
    event('notice', text=f'RAG 已就绪 · 本地 CPU · {len(engine.documents)} 个知识片段 · {label}：{sources} · ' + ('复用持久索引' if loaded else '新索引'))
    original = engine.search
    def search(query, *args, **kwargs):
        result = original(query, *args, **kwargs)
        if result:
            event('notice', text=f'RAG 检索完成 · 命中 {len(result)} 个片段')
        else:
            event('notice', text='RAG 检索完成 · 当前知识库没有达到相似度阈值的相关内容')
        return result
    engine.search = search
    return engine
