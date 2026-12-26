---
name: plannotator-side
description: Open Plannotator for the latest assistant reply directly in a right-hand WezTerm Viewer pane. Use when the user requests sidebar annotations or wants to open an existing local Plannotator session in WezTerm.
---

# Plannotator Sidebar

Run `node "<skill-directory>/scripts/open.mjs"` from the conversation's working directory. Resolve the script relative to this SKILL.md. Start promptly, since Plannotator targets the latest assistant reply. The helper opens a right split and waits for feedback without launching the system browser.

If the user asks to open an existing local Plannotator session, pass `--url <session-url>` to attach once. In that case the original command still receives feedback. If pane selection is ambiguous, resolve the source using WezTerm's pane list and pass `--pane-id <id>`. Never guess between unrelated panes.

Wait for the user to send feedback or dismiss the session. If needed, remind them to save and send before pressing Q. Apply requested revisions and carry forward any approval notes. A dismissal or empty result is not approval. Acknowledge it without starting further work.
