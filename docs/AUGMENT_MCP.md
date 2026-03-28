# Augment Remote MCP (auggie)

**What it is:** Remote MCP is best for accessing **other repositories** (passive code) or **environments without a local working tree**—so the agent can use Augment against GitHub-backed context from Cursor.

**Why we document it:** So the team can say we used **Augment’s remote MCP** during development (Cursor + `auggie` server) for cross-repo and indexed-GitHub context.

---

## Prerequisites

- Install the **Augment GitHub App** on your org (admin may need to approve).

---

## Setup in Cursor

1. Open **Settings** (top right) → **Tools & MCP** → **New MCP Server**.

2. Add the remote server. Example configuration:

```json
{
  "mcpServers": {
    "auggie": {
      "url": "https://api.augmentcode.com/mcp"
    }
  }
}
```

3. **Authenticate** — Cursor will prompt you; complete the browser login to connect.

4. **Verify** — the **auggie** server should show as connected under MCP settings.

---

## Notes

- **OAuth** uses localhost redirects. For **CI/servers**, prefer an **API key** instead (see Augment docs).
- After connecting the Augment GitHub App, **indexing** can take a few minutes.
- If tools don’t fire, try an explicit prompt, e.g.  
  `Use auggie to tell me about <github_org>/<repository_name>`.

---

## Troubleshooting

- Confirm you’re **connected to GitHub**.
- If the GitHub app is org-wide, ask your **org admin** to add you to the **Augment team** for remote MCP access.

---

## One-liner for demos / submissions

> We used **Cursor** with **Augment Remote MCP** (`auggie`) so the assistant could leverage **indexed GitHub repos** and remote context without cloning everything locally.

Adjust the wording to match what your team actually enabled.
