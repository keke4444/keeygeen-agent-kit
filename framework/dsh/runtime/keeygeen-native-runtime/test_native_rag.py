"""Offline RAG adapter regressions; no model/API or challenge execution."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('rag_under_test', Path(__file__).parent / 'runtime-patches' / 'native_rag.py')
rag = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rag)
rag.enable()
import numpy as np

class RagAdapterTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.workspace = self.root / 'workspace'
        self.workspace.mkdir()
        self.model = self.root / 'model'
        self.model.mkdir()
        (self.model / 'config.json').write_text('{}')
        self.events = []
        self.encode_calls = 0
        self.patches = [patch.object(rag, 'ROOT', self.root / 'state'), patch.object(rag, 'MODEL', self.model), patch.object(rag, 'encode', self.encode)]
        for item in self.patches:
            item.start(); self.addCleanup(item.stop)
    def encode(self, texts, model=None):
        self.encode_calls += 1
        return np.asarray([[1., 2., 3.] for text in texts], dtype=np.float32)
    def event(self, kind, **value):
        self.events.append((kind, value))
    def file(self, relative, content):
        path = self.workspace / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding='utf-8')
        return path
    def prepare(self):
        return rag.prepare(self.workspace, self.event)
    def test_txt_only_workspace_is_used(self):
        self.file('knowledge/guide.txt', 'Fixture shipping guide.')
        engine = self.prepare()
        self.assertEqual([d.content for d in engine.documents], ['Fixture shipping guide.'])
    def test_json_only_workspace_is_used(self):
        self.file('knowledge/guide.json', '[{"topic":"shipping guide"}]')
        self.assertIn('shipping guide', self.prepare().documents[0].content)
    def test_shared_knowledge_fallback(self):
        directory = rag.ROOT / 'knowledge'
        directory.mkdir(parents=True)
        (directory / 'guide.txt').write_text('Shared shipping guide.')
        self.assertEqual(self.prepare().documents[0].content, 'Shared shipping guide.')
    def test_valid_cache_reuses_vectors(self):
        self.file('knowledge/guide.txt', 'Cached shipping guide.')
        self.prepare(); self.assertEqual(self.encode_calls, 1)
        self.prepare(); self.assertEqual(self.encode_calls, 1)
        self.assertTrue(any('复用持久索引' in x[1]['text'] for x in self.events))
    def test_invalid_vector_shape_rebuilds(self):
        self.file('knowledge/guide.txt', 'Shipping guide.')
        self.prepare()
        vectors = next((rag.ROOT / 'rag-cache').glob('*/vectors.npy'))
        np.save(vectors, np.asarray([1.], dtype=np.float32))
        self.assertEqual(self.prepare().embeddings.shape, (1, 3))
        self.assertEqual(self.encode_calls, 2)
    def test_nan_cache_rebuilds(self):
        self.file('knowledge/guide.txt', 'Shipping guide.')
        self.prepare()
        vectors = next((rag.ROOT / 'rag-cache').glob('*/vectors.npy'))
        np.save(vectors, np.asarray([[float('nan'), 2., 3.]], dtype=np.float32))
        self.assertTrue(np.isfinite(self.prepare().embeddings).all())
    def test_bad_document_cache_rebuilds(self):
        self.file('knowledge/guide.txt', 'Shipping guide.')
        self.prepare()
        info = next((rag.ROOT / 'rag-cache').glob('*/documents.json'))
        info.write_text('[{"content":null,"source":"bad"}]')
        self.assertEqual(self.prepare().documents[0].content, 'Shipping guide.')
    def test_changed_source_invalidates_cache(self):
        p = self.file('knowledge/guide.txt', 'Old shipping guide.')
        self.prepare(); p.write_text('New shipping guide.')
        self.assertEqual(self.prepare().documents[0].content, 'New shipping guide.')
        self.assertEqual(self.encode_calls, 2)
    def test_no_match_stays_empty(self):
        self.file('knowledge/guide.txt', 'Shipping guide.')
        self.assertEqual(self.prepare().search('unrelated', threshold=1.1), [])
        self.assertIn('没有达到相似度阈值', self.events[-1][1]['text'])

if __name__ == '__main__':
    unittest.main(verbosity=2)
