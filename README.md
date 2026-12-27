# Orcha Agent UI Template

A full-stack **Hono + Vite (React SPA)** workspace for building, running, and inspecting durable AI agents and subagents with **[OrchaJS](https://github.com/Amarsia/orcha)** ([`orchajs` on npm](https://www.npmjs.com/package/orchajs)). Use it as a production starter or a hands-on reference for multi-step agent execution, subagent delegation, client-side approvals, and multimodal file input.

![Orcha Agent UI Workspace](docs/preview.png)

## Links

- **OrchaJS GitHub**: [github.com/Amarsia/orcha](https://github.com/Amarsia/orcha)
- **OrchaJS npm package**: [npmjs.com/package/orchajs](https://www.npmjs.com/package/orchajs)

---

## Why This Template

- **No separate backend required** — Everything runs inside a single Hono + Vite app. OrchaJS handles model calls, tool execution, subagent delegation, pause/resume approvals, and durable session history directly inside Hono routes—no separate Python/Node agent server, queue, or database setup needed.
- **Fast builds & sub-second cold starts** — Vite bundles the React SPA into `dist/client/` and `esbuild` + `orchajs/esbuild` bundles the Hono server + Orcha runtime into a single `dist/server.mjs` (~5–10s builds, slim container with zero `node_modules` at runtime).
- **`npm run dev` and go** — Install dependencies, drop an `AMARSIA_PROJECT_KEY` (or your own provider key) into `.env`, and run `npm run dev` for a complete, working agent workspace in under a minute.
- **Filesystem-convention agents** — Prompts, actions, subagents, skills, and tests live under `orcha/`. Swap providers/models or add new tools without touching the UI or streaming plumbing.
- **Production-ready from day one** — Ships with device-scoped session isolation (`X-Device-Id`), local/cloud session persistence, validated JSON Schema actions, and a multi-stage `Dockerfile` for Cloud Run / container hosting.

---

## What's Included

- **On-demand agent workspace** — Streaming NDJSON runs, collapsible sidebar, durable per-browser session history, and deep-linked sessions (`/?session=...`).
- **Subagent delegation & inspector** — `Orcha Agent` can delegate research tasks to the `researcher` subagent (`orcha/researcher/`) and lets you drill into the child session's full event timeline with breadcrumb navigation.
- **Interactive client actions** — `request_approval` pauses the durable run (`waiting_for_client_action`), renders an inline approval form in the UI, and resumes the exact paused run once resolved.
- **Built-in local actions** — Validated JSON Schema tools under `orcha/assistant/actions/` (`create_checklist`, `prioritize_tasks`, `build_risk_register`, `calculate_metrics`).
- **Image & document uploads** — Attach images, PDFs, Markdown, CSV, JSON, Word, or Excel files from the composer with inline image thumbnails and device-scoped serving (`/api/uploads/:fileId`).
- **Rich Markdown + compact step trace** — Renders GitHub-flavored Markdown alongside expandable steps for reasoning, tool calls (`Input` / `Output` / duration), skills, evaluations, and subagent runs.
- **Light, Cursor-style dark, and system themes** — Controlled via a lightweight `ThemeProvider` and `web/src/styles.css`.

---

## How the Orcha-Powered Design Works

1. **Filesystem-convention agents (`orcha/`)**
   - `orcha/index.ts` initializes OrchaJS with **Amarsia AI Gateway** + cloud session storage when `AMARSIA_PROJECT_KEY` is set, or direct provider keys (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_API_KEY`, `DEEPSEEK_API_KEY`) as fallback.
   - `orcha/assistant/` defines the primary `Orcha Agent` (`index.json`, `instructions.md`, `actions/`, and `tests/`).
   - `orcha/researcher/` defines a private subagent registered under `assistant.subagents`.
2. **Server-side execution (`server/app.ts`)**
   - Reads the per-browser `X-Device-Id` header (`server/lib/device.ts`) and scopes sessions and uploads to it.
   - Converts uploaded attachment IDs into Orcha file content items (`{ type: "file", filePath, mimeType }`).
   - Calls `assistant.run(...)` for new sessions or `assistant.resume(sessionId, ...)` for follow-up turns, streaming snapshots and canonical events over NDJSON.
   - Serves `dist/client/` statically in production with SPA fallback.
3. **Subagent & approval lifecycle (`server/app.ts`)**
   - `GET /api/sessions/:sessionId/subagents/:childSessionId` verifies parent lineage via `assistant.subagentEvents(childSessionId)`.
   - `POST /api/sessions/:sessionId/tools/:callId` submits client-action results back into `assistant.resume(sessionId, { toolResults })`.

---

## Quick Start

Requirements: **Node.js 20.9 or newer**.

### 1. Install dependencies & create `.env`

```bash
npm install
cp .env.example .env
```

### 2. Configure credentials

Choose either **Amarsia AI Gateway** (fastest setup — includes free credits, unified routing across providers, and cloud session storage) or **your own model provider keys**:

**Option A — Amarsia AI Gateway (Recommended, includes free credits):**

1. Sign up at [Amarsia](https://amarsia.com).
2. Open **Projects** → **Connect New Project**.
3. Copy the generated project key into `.env`:

```dotenv
AMARSIA_PROJECT_KEY=your_project_key
```

**Option B — Your own model provider keys:**

Leave `AMARSIA_PROJECT_KEY` empty and add the key matching the model configured in `orcha/assistant/index.json` and `orcha/researcher/index.json`:

```dotenv
OPENAI_API_KEY=your_key
# ANTHROPIC_API_KEY=
# GOOGLE_API_KEY=
# DEEPSEEK_API_KEY=
```

### 3. Start the workspace

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

`npm run dev` starts the Hono API server (`tsx watch server/index.ts` on port `3001`) alongside the Vite dev server (port `3000`, proxying `/api` to Hono). Restart the server or save a watched file when editing `orcha/`.

### 4. Production build & run

```bash
npm run build
npm start
```

---

## Standalone Agent Playground & Tests

Test and iterate on the compiled agents directly via Orcha CLI:

```bash
# Open the built-in Orcha Playground UI
npm run agent:playground

# Run declarative tests in orcha/assistant/tests/
npm run agent:test
```

---

## Customization Guide

- **Branding, accent, upload limits, and starter prompts**: `config/app.ts`
- **Primary agent model & behavior**: `orcha/assistant/index.json` and `orcha/assistant/instructions.md`
- **Subagent model & behavior**: `orcha/researcher/index.json` and `orcha/researcher/instructions.md`
- **Local & client actions**: `orcha/assistant/actions/*` (add a folder with `index.json` and `index.js` for OrchaJS to auto-discover it)
- **Workspace UI & custom client-action cards**: `web/src/components/agent-workspace.tsx`
- **Theme tokens & styles**: `web/src/styles.css`

---

## API Endpoints

| Route | Method | Description |
| --- | --- | --- |
| `/healthz` | `GET` | Health check endpoint returning `{ ok: true }`. |
| `/api/executions` | `POST` | Starts or resumes an agent run and streams NDJSON snapshots. |
| `/api/uploads` | `POST` | Validates and stores a device-scoped attachment under `.orcha/uploads/<deviceId>/`. |
| `/api/uploads/:fileId` | `GET` | Serves a device-owned attachment for image previews and downloads. Takes a `deviceId` query parameter because `<img>` and `<a>` cannot send headers. |
| `/api/sessions` | `GET` | Lists durable sessions owned by the current device. |
| `/api/sessions/:sessionId` | `GET` | Loads projected session details, history, and canonical events. |
| `/api/sessions/:sessionId/history` | `GET` | Loads paginated projected history. |
| `/api/sessions/:sessionId/events` | `GET` | Loads stable paginated canonical events. |
| `/api/sessions/:sessionId/subagents/:childSessionId` | `GET` | Loads canonical events for a child session owned by `sessionId`. |
| `/api/sessions/:sessionId/tools/:callId` | `POST` | Submits a pending client-action result and streams the resumed run. |

---

## Project Structure

```text
config/
  app.ts                Branding, accent color, upload limits, and starter prompts
orcha/
  index.ts              Orcha registry (Amarsia AI Gateway / direct providers + subagents)
  assistant/            Orcha Agent (instructions, actions, tests)
  researcher/           Private subagent delegated by Orcha Agent
scripts/
  build-server.mjs      esbuild + orchajs/esbuild bundler emitting dist/server.mjs
server/
  app.ts                Hono API routes, device checks, and dist/client static serving
  env.ts                Loads .env.local / .env before Orcha initialization
  index.ts              Node HTTP server entrypoint
  lib/                  Orcha runtime accessor, NDJSON stream, uploads, types, device helpers
web/
  index.html            SPA shell with pre-paint theme script
  public/               Static public assets (agent-mark.svg)
  src/
    main.tsx            Font imports, accent CSS variable, and React root
    styles.css          Light/dark theme tokens, timeline, subagent breadcrumb, and media styles
    components/         AgentWorkspace, RichMarkdown, ThemeProvider, ThemeSelector
```

---

## Deployment

Build and run the slim multi-stage container (`dist/server.mjs` + `dist/client/`):

```bash
docker build -t orcha-agent-ui .
docker run \
  --env-file .env \
  -p 3000:3000 \
  orcha-agent-ui
```

---

## License

MIT
