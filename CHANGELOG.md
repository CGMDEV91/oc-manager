# Changelog

`oc-manager start` and `oc-manager update` show the sections newer than the version you had. Newest first.

## 0.2.0 - Office pet and easier updates

- Office pet: add a cat, dog, leaf critter or robot to the office. Only the active pet levels up, from your agents' finished work, and every level gives stars.
- Care window like a handheld console: pet it, feed it, play seven minigames, teach tricks by drawing, walks, a shop with try-on previews and a photo button.
- The pet lives in the office: it sleeps and wakes with the care window, climbs on desks and gets up to mischief, in the same scene as your office.
- Office page: Live/Demo on top, a one-row toolbar with Agents and Office dropdowns and the pet buttons, demo controls in a collapsed "Test activity" section, bigger room on phones.
- Menu reordered. Errors and Notifications are now Logs, at the end, with Events and Failed requests tabs.
- Logs keep events and failed requests for 7 days by default. In Settings → Notifications you can keep them 30 days, or clear them every time the app starts.
- Demo never saves anything: the practice pet starts over when you switch to Live, leave the page or restart.
- README rewritten: short install first, details collapsed, Office screenshots. Full agent names in the Office narration.
- `oc-manager start` installs on first use, applies updates (checks requirements, copies the database, rebuilds, shows what is new) and ends with a summary. It no longer starts with the computer.

## 0.1.0 - First release

- Proxy for Gemini free tier accounts in OpenCode and Claude Code, dashboard with usage, limits and errors.
- Store for agents, skills and MCP servers. Office tab with your agents at work.
