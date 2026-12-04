"""In-memory limiter for dashboard logins (single process, local app).

Behind nginx every client has the same address, so attempts are counted per username and globally.
An attempt is counted before the password is checked, so parallel requests cannot slip through.
"""
import math
import threading
import time
from collections import defaultdict, deque


class LoginLimiter:
    def __init__(self, per_user: int = 5, global_limit: int = 20, window_s: int = 300):
        self.per_user, self.global_limit, self.window_s = per_user, global_limit, window_s
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def acquire(self, username: str) -> int:
        """Registers an attempt. Returns 0 if allowed, else the seconds to wait."""
        now = time.monotonic()
        keys = (("*", self.global_limit), (f"user:{username.lower()}", self.per_user))
        with self._lock:
            for key, hits in list(self._hits.items()):
                while hits and now - hits[0] > self.window_s:
                    hits.popleft()
                if not hits:
                    del self._hits[key]
            for key, limit in keys:
                if len(self._hits.get(key, ())) >= limit:
                    return max(1, math.ceil(self.window_s - (now - self._hits[key][0])))
            for key, _ in keys:
                self._hits[key].append(now)
        return 0

    def success(self, username: str) -> None:
        with self._lock:
            self._hits.pop(f"user:{username.lower()}", None)
            if self._hits.get("*"):
                self._hits["*"].pop()
