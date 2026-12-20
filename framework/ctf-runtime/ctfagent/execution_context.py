"""Run identity shared by evidence writers without coupling them to the web UI."""
from contextlib import contextmanager
from contextvars import ContextVar
import uuid
_run = ContextVar('keeygeen_evidence_run', default='')
def current_run_id():
    return _run.get()
@contextmanager
def evidence_run(run_id=''):
    token = _run.set(run_id or uuid.uuid4().hex)
    try:
        yield _run.get()
    finally:
        _run.reset(token)
