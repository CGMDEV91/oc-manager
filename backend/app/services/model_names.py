"""Model names are always "<account name> - <model name>", in OpenCode and in the dashboard."""
import re

_UPPER = {"tts": "TTS", "gpt": "GPT", "it": "IT", "er": "ER"}


def pretty(upstream: str) -> str:
    """'gemini-3.1-flash-lite' -> 'Gemini 3.1 Flash Lite'. Used when the catalogue does not know the model."""
    words = [w for w in re.split(r"[-_]", upstream.removeprefix("models/")) if w]
    return " ".join(_UPPER.get(w.lower(), w[:1].upper() + w[1:]) for w in words)


def compose(account: str, model: str) -> str:
    return f"{account.strip()} - {model}"


def model_part(account: str, display_name: str) -> str | None:
    """The model part of a name that follows the pattern for this account, or None."""
    prefix = f"{account.strip()} - "
    return display_name[len(prefix):] if display_name.startswith(prefix) and len(display_name) > len(prefix) else None
