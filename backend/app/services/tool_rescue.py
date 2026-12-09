"""Tool calls written as text, turned back into real tool calls (0.18.0, ADR-046; idea from FreeLLMAPI, MIT).

Open-weight models (Qwen, Llama on Groq or Cerebras, Kimi, DeepSeek, GLM) often write a tool call as plain text in
their own training format instead of a structured `tool_calls` array, above all right after Autoswitch moved a
conversation from another model. OpenCode and Claude Code then see prose, take it as the final answer and the task stops.

Four formats are recognised:
  1. Kimi / DeepSeek tokens:  <|tool_calls_section_begin|><|tool_call_begin|>functions.NAME:0<|tool_call_argument_begin|>{…}<|tool_call_end|>
  2. Llama / Groq tags:       <function=NAME>{…}</function>   or   <function=NAME{…}</function>
  3. Qwen / Hermes XML:       <tool_call>{"name": …, "arguments": …}</tool_call>   (one or more)
  4. A whole message that is one JSON object (or a list of them), bare or in a ```json fence: {"name": KNOWN, "arguments": {…}}

A call is only accepted when its name is one of the request's tools and its arguments are a JSON object; otherwise the
text is left as it was. Everything here works on OpenAI Chat Completions objects, which is what the OpenAI-compatible
providers send and what the Anthropic bridge translates from, so OpenCode and Claude Code both get it.
"""
import json
import re
import uuid
from copy import deepcopy

HOLD_LIMIT = 16_000   # characters held back while a reply looks like a tool call; past this it streams as text
MARKERS = ("<|tool_calls_section_begin|>", "<|tool_call_begin|>", "<function=", "<tool_call>", "{", "[{", "```json", "```\n{")

_KIMI = re.compile(r"<\|tool_call_begin\|>\s*(?:functions\.)?([\w.-]+?)(?::\d+)?\s*<\|tool_call_argument_begin\|>\s*(.*?)\s*<\|tool_call_end\|>", re.S)
_LLAMA = re.compile(r"<function=([\w.-]+)>?\s*(\{.*?\})\s*</function>", re.S)
_HERMES = re.compile(r"<tool_call>\s*(.*?)\s*</tool_call>", re.S)
_FENCE = re.compile(r"^```(?:json)?\s*\n?(.*?)\n?```$", re.S)


def tool_names(body: dict) -> set[str]:
    """The tools a request offers, in OpenAI's shape ({"type": "function", "function": {"name"}}) or Anthropic's ({"name"})."""
    names = set()
    for t in body.get("tools") or []:
        if isinstance(t, dict):
            name = (t.get("function") or {}).get("name") if isinstance(t.get("function"), dict) else t.get("name")
            if isinstance(name, str):
                names.add(name)
    return names


def _args(value) -> dict | None:
    if isinstance(value, dict):
        return value
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            return None
        return value if isinstance(value, dict) else None
    return None


def _call(name, arguments, names: set[str]) -> dict | None:
    args = _args(arguments if arguments is not None else {})
    if not isinstance(name, str) or name not in names or args is None:
        return None
    return {"id": f"call_{uuid.uuid4().hex[:24]}", "type": "function",
            "function": {"name": name, "arguments": json.dumps(args, ensure_ascii=False)}}


def _from_object(obj, names: set[str]) -> dict | None:
    if not isinstance(obj, dict):
        return None
    if isinstance(obj.get("function"), dict):   # {"type": "function", "function": {"name", "arguments"}}
        obj = obj["function"]
    return _call(obj.get("name"), obj.get("arguments", obj.get("parameters")), names)


def parse(text: str, names: set[str]) -> tuple[str, list[dict]] | None:
    """(text before the calls, calls) when the text is tool calls in one of the known formats, else None."""
    if not text or not names:
        return None
    t = text.strip()
    for pattern, build in ((_KIMI, lambda m: _call(m.group(1), m.group(2), names)),
                           (_LLAMA, lambda m: _call(m.group(1), m.group(2), names)),
                           (_HERMES, lambda m: _from_object(_loads(m.group(1)), names))):
        found = list(pattern.finditer(t))
        if not found:
            continue
        calls = [build(m) for m in found]
        if not all(calls):
            return None
        before = t[:found[0].start()]
        before = before.split("<|tool_calls_section_begin|>")[0].strip()
        return before, calls
    fenced = _FENCE.match(t)
    data = _loads(fenced.group(1) if fenced else t)
    items = data if isinstance(data, list) else [data]
    if not items or data is None:
        return None
    calls = [_from_object(i, names) for i in items]
    return ("", calls) if all(calls) else None


def _loads(text: str):
    try:
        return json.loads(text)
    except ValueError:
        return None


def could_be(text: str) -> bool:
    """True while the start of a reply may still turn out to be a tool call written as text."""
    t = text.lstrip()
    return not t or any(m.startswith(t) or t.startswith(m) for m in MARKERS)


def rescue_message(data: dict, names: set[str]) -> bool:
    """A whole (not streamed) Chat Completions answer: its text becomes tool calls when it is one. True when changed."""
    choices = data.get("choices") if isinstance(data, dict) else None
    if not choices or not isinstance(choices[0], dict):
        return False
    msg = choices[0].get("message") or {}
    if msg.get("tool_calls") or not isinstance(msg.get("content"), str):
        return False
    found = parse(msg["content"], names)
    if not found:
        return False
    before, calls = found
    msg["content"] = before or None
    msg["tool_calls"] = calls
    choices[0]["finish_reason"] = "tool_calls"
    return True


class StreamRescue:
    """The same for a streamed answer, one Chat Completions chunk at a time (choice 0 only).

    Text passes through untouched unless the reply *starts* like a tool call: then it is held back until the message
    ends, and sent either as real tool_calls (parsed) or as the text it was (not parsed)."""

    def __init__(self, names: set[str]):
        self.names = names
        self.phase = "detect"      # detect -> pass | hold
        self.buf = ""
        self.template: dict | None = None
        self.repaired = 0

    def _chunk(self, delta: dict, finish: str | None = None) -> dict:
        base = deepcopy(self.template or {"object": "chat.completion.chunk"})
        base.pop("usage", None)
        base["choices"] = [{"index": 0, "delta": delta, "finish_reason": finish}]
        return base

    def _release(self) -> list[dict]:
        text, self.buf, self.phase = self.buf, "", "pass"
        return [self._chunk({"content": text})] if text else []

    def _settle(self) -> list[dict]:
        """The message ended while text was held: tool calls if it parses, the text otherwise."""
        if self.phase == "pass" or not self.buf:
            self.phase = "pass"
            return []
        found = parse(self.buf, self.names)
        if not found:
            return self._release()
        before, calls = found
        self.buf, self.phase = "", "pass"
        self.repaired += len(calls)
        out = [self._chunk({"content": before})] if before else []
        out.append(self._chunk({"tool_calls": [{"index": i, **c} for i, c in enumerate(calls)]}))
        return out

    def feed(self, obj: dict) -> list[dict]:
        choices = obj.get("choices") if isinstance(obj, dict) else None
        if not choices or not isinstance(choices[0], dict) or self.phase == "pass":
            return [obj]
        if self.template is None:
            self.template = {k: v for k, v in obj.items() if k != "choices"}
        choice = choices[0]
        delta = choice.get("delta") or {}
        finish = choice.get("finish_reason")
        out: list[dict] = []
        if delta.get("tool_calls"):          # real tool calls: whatever was held is text
            out += self._release()
            return out + [obj]
        content = delta.get("content")
        if isinstance(content, str) and content and self.phase != "pass":
            self.buf += content
            if self.phase == "detect" and not could_be(self.buf):
                out += self._release()
            elif self.phase == "detect" and self.buf.strip() and any(self.buf.lstrip().startswith(m) for m in MARKERS):
                self.phase = "hold"
            if self.phase == "hold" and len(self.buf) > HOLD_LIMIT:
                out += self._release()
            rest = {k: v for k, v in delta.items() if k != "content"}
            if rest or finish or obj.get("usage"):
                kept = deepcopy(obj)
                kept["choices"][0]["delta"] = rest
                kept["choices"][0]["finish_reason"] = None
                if rest or obj.get("usage"):
                    out.append(kept)
        elif not finish:
            out.append(obj)
        if finish:
            settled = self._settle()
            out += settled
            last = deepcopy(obj)
            last["choices"][0]["delta"] = {}
            if any(c["choices"][0]["delta"].get("tool_calls") for c in settled):
                last["choices"][0]["finish_reason"] = "tool_calls"
            out.append(last)
        return out

    def finish(self) -> list[dict]:
        """The stream ended without a finish_reason: whatever is held goes out."""
        return self._settle()
