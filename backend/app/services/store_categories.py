"""One list of categories for everything the Store shows (ADR-033). Where a source publishes its own category it is
translated; otherwise it is guessed from the words of the name and description, so it can be wrong."""
import re
from typing import Literal

Category = Literal["", "development", "testing", "devops", "data", "security", "docs", "design", "business", "productivity", "other"]

# Order matters: the first group with a matching word wins, so the narrow ones come before "development".
_WORDS = (
    ("security", "security secur vulnerab pentest compliance governance audit auth oauth secret encrypt threat"),
    ("testing", "testing test qa quality review lint debug performance accessibility benchmark"),
    ("devops", "devops infrastructure deploy deployment cloud kubernetes docker terraform aws azure gcp monitoring observability logs ci operations server sre network"),
    ("data", "data database sql postgres mysql mongodb redis analytics ml ai llm rag embedding machine vector math memory science"),
    ("design", "design figma ui ux css image video creative art animation theme brand canvas"),
    ("docs", "docs doc documentation writing writer readme research learning pdf docx pptx markdown translate knowledge"),
    ("business", "business marketing sales finance payment payments crm seo product legal hr ecommerce commerce invoice stock trading"),
    ("development", "code coding develop developer development programming github gitlab git api sdk frontend backend python javascript typescript java rust golang php ruby swift kotlin react vue angular mobile web languages modernization migration blockchain game gaming refactor lsp"),
    ("productivity", "productivity automation workflow workflows utilities orchestration calendar email slack notion jira task tasks note notes meeting location"),
)
_GROUPS = [(name, set(words.split())) for name, words in _WORDS]
# Categories as the sources write them.
_PUBLISHED = {"development": "development", "languages": "development", "api": "development", "modernization": "development",
              "migration": "development", "blockchain": "development", "gaming": "development", "tooling": "development",
              "testing": "testing", "quality": "testing", "performance": "testing", "accessibility": "testing",
              "infrastructure": "devops", "deployment": "devops", "monitoring": "devops", "operations": "devops",
              "data": "data", "database": "data", "ai-ml": "data", "math": "data", "memory": "data",
              "security": "security", "governance": "security", "documentation": "docs", "learning": "docs", "research": "docs",
              "design": "design", "creative": "design", "business": "business", "marketing": "business", "finance": "business",
              "payments": "business", "productivity": "productivity", "automation": "productivity", "workflows": "productivity",
              "utilities": "productivity", "orchestration": "productivity", "location": "productivity",
              # folders of VoltAgent/awesome-claude-code-subagents
              "core-development": "development", "language-specialists": "development", "quality-security": "testing",
              "data-ai": "data", "developer-experience": "development", "business-product": "business",
              "meta-orchestration": "productivity", "research-analysis": "docs"}


def published(category: str | None) -> str:
    return _PUBLISHED.get(re.sub(r"^\d+-", "", str(category or "").lower()), "")


def guess(*texts: str) -> str:
    """The earlier text counts first: pass the name before the description."""
    for text in texts:
        words = re.findall(r"[a-z]+", text.lower())
        scores = {name: sum(w in group or w.rstrip("s") in group for w in words) for name, group in _GROUPS}
        best = max(scores, key=scores.get)   # ties go to the first group
        if scores[best]:
            return best
    return "other"
