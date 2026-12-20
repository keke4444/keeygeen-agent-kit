"""Deterministic retry check for the streaming relay gap; no network needed."""
import sys

from keeygeen_workbench import stream_visibility as sv

sv.MODEL_RETRY_DELAYS = (0.0, 0.0)
REASONING_ONLY = "{'message': 'upstream returned reasoning without output text; retry', 'type': 'upstream_error'}"


class FakeStream:
    def __init__(self, text='ok'):
        self.closed = False
        self.text = text
        self.response = self

    def iter_lines(self):
        yield 'data: ' + '{"id":"x","model":"m","choices":[{"index":0,"delta":{"content":"%s"},"finish_reason":null}]}' % self.text
        yield 'data: ' + '{"id":"x","model":"m","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}'
        yield 'data: [DONE]'

    def close(self):
        self.closed = True


def run(create, **extra):
    events = []
    reply = sv.sync_completion(create, {'model': 'deepseek-test', 'messages': [{'role': 'user', 'content': 'hi'}], **extra}, lambda kind, **data: events.append((kind, data)))
    return reply, events


def test_retries_reasoning_only_then_disables_thinking():
    calls = []

    def create(**kwargs):
        calls.append(kwargs)
        if len(calls) < 3:
            raise RuntimeError(REASONING_ONLY)
        return FakeStream()

    reply, events = run(create)
    assert reply.choices[0].message.content == 'ok'
    assert len(calls) == 3, calls
    assert calls[-1]['extra_body']['thinking'] == {'type': 'disabled'}
    assert 'reasoning_effort' not in calls[-1]
    notices = [data['text'] for kind, data in events if kind == 'notice']
    assert len(notices) == 2, notices


def test_fatal_auth_error_is_not_retried():
    calls = []

    def create(**kwargs):
        calls.append(kwargs)
        raise RuntimeError("Error code: 401 - {'type': 'invalid_api_key'}")

    try:
        run(create)
    except RuntimeError as exc:
        assert 'invalid_api_key' in str(exc)
    else:
        raise AssertionError('expected failure')
    assert len(calls) == 1, calls


def test_request_validation_error_is_not_retried():
    calls = []

    def create(**kwargs):
        calls.append(kwargs)
        raise RuntimeError("Error code: 400 - {'type': 'invalid_request_error', 'message': 'maximum context length exceeded'}")

    try:
        run(create)
    except RuntimeError:
        pass
    else:
        raise AssertionError('expected failure')
    assert len(calls) == 1, calls


def test_retry_budget_is_bounded():
    calls = []

    def create(**kwargs):
        calls.append(kwargs)
        raise RuntimeError(REASONING_ONLY)

    try:
        run(create)
    except RuntimeError as exc:
        assert 'reasoning without output' in str(exc)
    else:
        raise AssertionError('expected failure')
    assert len(calls) == sv.MODEL_ATTEMPTS, calls


if __name__ == '__main__':
    for name, value in sorted(globals().items()):
        if name.startswith('test_'):
            value()
            print('PASS', name)
    print('ALL PASS')
