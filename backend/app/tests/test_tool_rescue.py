"""Tool calls written as text (services/tool_rescue.py)."""
import json

import pytest

from app.services.tool_rescue import StreamRescue, could_be, parse, rescue_message, tool_names

NAMES = {"read", "bash"}
ARGS = {"path": "src/app.py"}


@pytest.mark.parametrize("text", [
    '<|tool_calls_section_begin|><|tool_call_begin|>functions.read:0<|tool_call_argument_begin|>{"path": "src/app.py"}<|tool_call_end|><|tool_calls_section_end|>',
    '<function=read>{"path": "src/app.py"}</function>',
    '<function=read{"path": "src/app.py"}</function>',
    '<tool_call>\n{"name": "read", "arguments": {"path": "src/app.py"}}\n</tool_call>',
    '{"name": "read", "arguments": {"path": "src/app.py"}}',
    '```json\n{"name": "read", "parameters": {"path": "src/app.py"}}\n```',
    '{"type": "function", "function": {"name": "read", "arguments": "{\\"path\\": \\"src/app.py\\"}"}}',
])
def test_every_known_format_becomes_a_call(text):
    before, calls = parse(text, NAMES)
    assert before == ""
    assert [(c["function"]["name"], json.loads(c["function"]["arguments"])) for c in calls] == [("read", ARGS)]
    assert calls[0]["type"] == "function" and calls[0]["id"].startswith("call_")


def test_several_calls_and_text_before_them():
    text = 'Let me look.\n<tool_call>{"name": "read", "arguments": {"path": "a"}}</tool_call><tool_call>{"name": "bash", "arguments": {"command": "ls"}}</tool_call>'
    before, calls = parse(text, NAMES)
    assert before == "Let me look."
    assert [c["function"]["name"] for c in calls] == ["read", "bash"]


@pytest.mark.parametrize("text", [
    '<function=delete_everything>{"x": 1}</function>',          # not one of the request's tools
    '<tool_call>{"name": "read", "arguments": not json}</tool_call>',
    '{"name": "read", "arguments": [1, 2]}',                      # arguments must be an object
    '{"answer": 42}',                                             # plain JSON the model was asked for
    'The function <function=read> reads a file.',                 # prose about a tag
    'Plain answer.',
])
def test_anything_else_stays_text(text):
    assert parse(text, NAMES) is None


def test_a_whole_answer_is_rewritten():
    data = {"choices": [{"index": 0, "message": {"role": "assistant", "content": '<function=bash>{"command": "ls"}</function>'}, "finish_reason": "stop"}]}
    assert rescue_message(data, NAMES) is True
    msg = data["choices"][0]["message"]
    assert msg["content"] is None and msg["tool_calls"][0]["function"]["name"] == "bash"
    assert data["choices"][0]["finish_reason"] == "tool_calls"
    plain = {"choices": [{"message": {"content": "hello"}}]}
    assert rescue_message(plain, NAMES) is False and plain["choices"][0]["message"] == {"content": "hello"}


def _chunks(pieces, finish="stop"):
    out = [{"id": "c1", "object": "chat.completion.chunk", "model": "m", "choices": [{"index": 0, "delta": {"role": "assistant"}, "finish_reason": None}]}]
    out += [{"id": "c1", "object": "chat.completion.chunk", "model": "m", "choices": [{"index": 0, "delta": {"content": p}, "finish_reason": None}]} for p in pieces]
    out.append({"id": "c1", "object": "chat.completion.chunk", "model": "m", "choices": [{"index": 0, "delta": {}, "finish_reason": finish}]})
    return out


def _run(chunks, names=NAMES):
    r = StreamRescue(names)
    out = [o for c in chunks for o in r.feed(c)] + r.finish()
    text = "".join(o["choices"][0]["delta"].get("content") or "" for o in out)
    calls = [t for o in out for t in o["choices"][0]["delta"].get("tool_calls") or []]
    finish = [o["choices"][0]["finish_reason"] for o in out if o["choices"][0]["finish_reason"]]
    return text, calls, finish, r


def test_a_streamed_call_split_across_many_chunks():
    text = '<tool_call>{"name": "read", "arguments": {"path": "src/app.py"}}</tool_call>'
    pieces = [text[i:i + 7] for i in range(0, len(text), 7)]
    got, calls, finish, r = _run(_chunks(pieces))
    assert got == ""
    assert [(c["index"], c["function"]["name"], json.loads(c["function"]["arguments"])) for c in calls] == [(0, "read", ARGS)]
    assert finish == ["tool_calls"] and r.repaired == 1


def test_ordinary_text_streams_as_it_comes():
    r = StreamRescue(NAMES)
    first = r.feed(_chunks(["Hello", " there"])[1])
    assert first[0]["choices"][0]["delta"]["content"] == "Hello"   # not held: it cannot be a call
    got, calls, finish, _ = _run(_chunks(["Hello", " there"]))
    assert (got, calls, finish) == ("Hello there", [], ["stop"])


def test_text_that_only_looked_like_a_call_is_given_back_whole():
    got, calls, finish, r = _run(_chunks(['{"answer"', ': 42}']))
    assert (got, calls, finish, r.repaired) == ('{"answer": 42}', [], ["stop"], 0)


def test_real_tool_calls_and_requests_without_tools_are_untouched():
    real = _chunks([])
    real.insert(1, {"choices": [{"index": 0, "delta": {"tool_calls": [{"index": 0, "id": "x", "function": {"name": "read", "arguments": "{}"}}]}, "finish_reason": None}]})
    got, calls, finish, r = _run(real)
    assert calls[0]["id"] == "x" and r.repaired == 0
    assert could_be("") and could_be("  <fun") and not could_be("Sure")


def test_tool_names_from_both_shapes():
    assert tool_names({"tools": [{"type": "function", "function": {"name": "read"}}, {"name": "bash", "input_schema": {}}]}) == {"read", "bash"}
    assert tool_names({}) == set()
