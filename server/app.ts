import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono, type Context } from "hono";
import type { AgentContentInput, MessageContentInput } from "orchajs";

import { appConfig } from "@/config/app";
import { executionResponse } from "@/server/lib/execution-response";
import { applyHtmlMeta, requestOrigin } from "@/server/lib/html-meta";
import { apiError, assistant, canAccessSession, ownedSession } from "@/server/lib/orcha-server";
import { resolveVisitorUpload, saveVisitorUpload, UploadError } from "@/server/lib/uploads";
import { resolveVisitor, responseHeaders } from "@/server/lib/visitor";

async function loadAllHistory(sessionId: string) {
  const first = await assistant().history(sessionId, { page: 1, pageSize: 100 });
  const items = [...first.items];
  let page = 1;
  let hasMore = first.hasMore;
  while (hasMore && page < 10) {
    page += 1;
    const next = await assistant().history(sessionId, { page, pageSize: 100 });
    items.push(...next.items);
    hasMore = next.hasMore;
  }
  return { snapshot: first, items };
}

async function loadAllEvents(sessionId: string) {
  const first = await assistant().events(sessionId, { page: 1, pageSize: 100 });
  const events = [...first.events];
  let page = 1;
  let hasMore = first.hasMore;
  while (hasMore && page < 10) {
    page += 1;
    const next = await assistant().events(sessionId, {
      page,
      pageSize: 100,
      throughSequence: first.throughSequence,
    });
    events.push(...next.events);
    hasMore = next.hasMore;
  }
  return events;
}

async function loadAllSubagentEvents(childSessionId: string) {
  const first = await assistant().subagentEvents(childSessionId, { page: 1, pageSize: 100 });
  const events = [...first.events];
  let page = 1;
  let hasMore = first.hasMore;
  while (hasMore && page < 10) {
    page += 1;
    const next = await assistant().subagentEvents(childSessionId, {
      page,
      pageSize: 100,
      throughSequence: first.throughSequence,
    });
    events.push(...next.events);
    hasMore = next.hasMore;
  }
  return { first, events };
}

export const app = new Hono();

app.onError((error, c) => {
  console.error("[agent-ui] Unhandled request error:", error);
  if (c.req.path.startsWith("/api/")) {
    return c.json({ error: "Internal server error." }, 500);
  }
  return c.text("Internal Server Error", 500);
});

app.get("/healthz", (c) => c.json({ ok: true }));

app.post("/api/executions", async (c) => {
  const visitor = resolveVisitor(c.req.raw);
  try {
    const body = (await c.req.json()) as {
      prompt?: unknown;
      sessionId?: unknown;
      attachments?: unknown;
    };
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    const sessionId = typeof body.sessionId === "string" ? body.sessionId : undefined;
    const attachmentIds = Array.isArray(body.attachments)
      ? body.attachments.filter((value): value is string => typeof value === "string")
      : [];
    if ((!prompt && attachmentIds.length === 0) || prompt.length > 20_000) {
      return Response.json(
        { error: "Provide instructions or attach a file. Instructions may not exceed 20,000 characters." },
        { status: 400, headers: responseHeaders(visitor) },
      );
    }
    if (attachmentIds.length > appConfig.maxFilesPerRun) {
      return Response.json(
        { error: `Attach at most ${appConfig.maxFilesPerRun} files per run.` },
        { status: 400, headers: responseHeaders(visitor) },
      );
    }
    const contentItems: MessageContentInput[] = [];
    let firstFileName = "";
    for (const attachmentId of attachmentIds) {
      const { metadata, filePath } = await resolveVisitorUpload(visitor.id, attachmentId);
      firstFileName ||= metadata.name;
      contentItems.push({ type: "file", filePath, mimeType: metadata.mimeType });
    }
    if (prompt) contentItems.push({ type: "text", text: prompt });
    const content: AgentContentInput =
      attachmentIds.length === 0 && prompt ? prompt : contentItems;

    const agent = assistant();
    if (sessionId) await ownedSession(c.req.raw, sessionId, visitor.id);
    const execution = sessionId
      ? agent.resume(sessionId, { content, clientCapabilities: agent.clientTools })
      : agent.run({
          content,
          clientCapabilities: agent.clientTools,
          name:
            prompt.replace(/\s+/g, " ").slice(0, 64) ||
            firstFileName.slice(0, 64) ||
            appConfig.name,
          metadata: { visitorId: visitor.id },
        });
    return executionResponse(execution, agent, visitor);
  } catch (error) {
    return apiError(error, "The execution could not be started.", visitor);
  }
});

app.post("/api/uploads", async (c) => {
  const visitor = resolveVisitor(c.req.raw);
  try {
    const formData = await c.req.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return Response.json(
        { error: "No file provided." },
        { status: 400, headers: responseHeaders(visitor) },
      );
    }
    const upload = await saveVisitorUpload(visitor.id, file);
    return Response.json(
      {
        id: upload.id,
        name: upload.name,
        mimeType: upload.mimeType,
        size: upload.size,
      },
      { headers: responseHeaders(visitor) },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "File upload failed." },
      {
        status: error instanceof UploadError ? error.status : 500,
        headers: responseHeaders(visitor),
      },
    );
  }
});

app.get("/api/uploads/:fileId", async (c) => {
  const visitor = resolveVisitor(c.req.raw);
  try {
    const fileId = c.req.param("fileId");
    const { metadata, filePath } = await resolveVisitorUpload(visitor.id, fileId);
    const bytes = await readFile(filePath);
    const headers = responseHeaders(visitor);
    headers.set("Content-Type", metadata.mimeType);
    headers.set("Content-Length", String(bytes.byteLength));
    headers.set("Cache-Control", "private, max-age=3600");
    return new Response(bytes, { status: 200, headers });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "File could not be loaded." },
      {
        status: error instanceof UploadError ? error.status : 500,
        headers: responseHeaders(visitor),
      },
    );
  }
});

app.get("/api/sessions", async (c) => {
  const visitor = resolveVisitor(c.req.raw);
  try {
    const sessions = await assistant().list({
      page: 1,
      pageSize: 100,
      metadata: { visitorId: visitor.id },
    });
    const items = sessions.items.filter((session) => canAccessSession(session, visitor.id));
    return Response.json(
      { ...sessions, items },
      { headers: responseHeaders(visitor) },
    );
  } catch (error) {
    return apiError(error, "Sessions could not be loaded.", visitor);
  }
});

app.get("/api/sessions/:sessionId", async (c) => {
  const visitor = resolveVisitor(c.req.raw);
  try {
    const sessionId = c.req.param("sessionId");
    await ownedSession(c.req.raw, sessionId, visitor.id);
    const [historyResult, events] = await Promise.all([
      loadAllHistory(sessionId),
      loadAllEvents(sessionId),
    ]);
    return Response.json(
      { ...historyResult.snapshot, history: historyResult.items, events },
      { headers: responseHeaders(visitor) },
    );
  } catch (error) {
    return apiError(error, "Session could not be loaded.", visitor);
  }
});

app.get("/api/sessions/:sessionId/history", async (c) => {
  const visitor = resolveVisitor(c.req.raw);
  try {
    const sessionId = c.req.param("sessionId");
    await ownedSession(c.req.raw, sessionId, visitor.id);
    const page = Math.max(1, Number(c.req.query("page")) || 1);
    const result = await assistant().history(sessionId, { page, pageSize: 100 });
    return Response.json(result, { headers: responseHeaders(visitor) });
  } catch (error) {
    return apiError(error, "History could not be loaded.", visitor);
  }
});

app.get("/api/sessions/:sessionId/events", async (c) => {
  const visitor = resolveVisitor(c.req.raw);
  try {
    const sessionId = c.req.param("sessionId");
    await ownedSession(c.req.raw, sessionId, visitor.id);
    const page = Math.max(1, Number(c.req.query("page")) || 1);
    const throughSequence = Number(c.req.query("throughSequence")) || undefined;
    const result = await assistant().events(sessionId, { page, pageSize: 100, throughSequence });
    return Response.json(result, { headers: responseHeaders(visitor) });
  } catch (error) {
    return apiError(error, "Events could not be loaded.", visitor);
  }
});

app.get("/api/sessions/:sessionId/subagents/:childSessionId", async (c) => {
  const visitor = resolveVisitor(c.req.raw);
  try {
    const sessionId = c.req.param("sessionId");
    const childSessionId = c.req.param("childSessionId");
    await ownedSession(c.req.raw, sessionId, visitor.id);

    const { first, events } = await loadAllSubagentEvents(childSessionId);
    const created = events.find((event) => event.type === "session.created");
    const lineage = (created?.data as { lineage?: { parentSessionId?: string } } | undefined)
      ?.lineage;
    if (lineage?.parentSessionId && lineage.parentSessionId !== sessionId) {
      return Response.json(
        { error: "Subagent session does not belong to this parent session." },
        { status: 403, headers: responseHeaders(visitor) },
      );
    }

    const terminalRun = [...events]
      .reverse()
      .find(
        (event) =>
          event.type === "run.completed" ||
          event.type === "run.failed" ||
          event.type === "run.paused",
      );
    const derivedStatus =
      terminalRun?.type === "run.completed"
        ? "completed"
        : terminalRun?.type === "run.failed"
          ? "failed"
          : terminalRun?.type === "run.paused"
            ? String((terminalRun.data as { status?: string } | undefined)?.status ?? "paused")
            : events.length > 0
              ? "running"
              : first.status;

    return Response.json(
      {
        sessionId: childSessionId,
        agent: first.agent,
        status: derivedStatus,
        events,
      },
      { headers: responseHeaders(visitor) },
    );
  } catch (error) {
    return apiError(error, "Subagent session could not be loaded.", visitor);
  }
});

app.post("/api/sessions/:sessionId/tools/:callId", async (c) => {
  const visitor = resolveVisitor(c.req.raw);
  try {
    const sessionId = c.req.param("sessionId");
    const callId = c.req.param("callId");
    const session = await ownedSession(c.req.raw, sessionId, visitor.id);
    const pending = session.pendingClientActions.find((item) => item.callId === callId);
    if (!pending) {
      return Response.json(
        { error: "Pending action not found." },
        { status: 404, headers: responseHeaders(visitor) },
      );
    }
    const body = (await c.req.json()) as { output?: unknown };
    if (!body || !("output" in body)) {
      return Response.json(
        { error: "Action output is required." },
        { status: 400, headers: responseHeaders(visitor) },
      );
    }
    const agent = assistant();
    const execution = agent.resume(sessionId, {
      toolResults: [{ callId, output: body.output }],
    });
    return executionResponse(execution, agent, visitor);
  } catch (error) {
    return apiError(error, "The action could not be resolved.", visitor);
  }
});

const clientRoot = path.resolve(process.cwd(), "dist", "client");
const indexPath = path.join(clientRoot, "index.html");

if (process.env.NODE_ENV === "production" && existsSync(indexPath)) {
  const indexHtml = readFileSync(indexPath, "utf8");
  const renderAppHtml = (c: Context) => {
    const visitor = resolveVisitor(c.req.raw);
    if (visitor.cookie) c.header("Set-Cookie", visitor.cookie);
    c.header("X-Orcha-Visitor-Id", visitor.token);
    c.header("Cache-Control", "no-store");
    const title = appConfig.agentLabel ? `${appConfig.name} — ${appConfig.agentLabel}` : appConfig.name;
    return c.html(
      applyHtmlMeta(indexHtml, {
        title,
        description: appConfig.description,
        icon: appConfig.icon,
        origin: requestOrigin(c.req.raw),
      }),
    );
  };
  app.use("/assets/*", async (c, next) => {
    await next();
    if (c.res.ok) c.header("Cache-Control", "public, max-age=31536000, immutable");
  });
  app.use("/*", async (c, next) => {
    await next();
    if (c.req.path.startsWith("/api/") || c.req.path.startsWith("/assets/")) return;
    if (c.res.headers.get("Content-Type")?.includes("text/html")) {
      c.header("Cache-Control", "no-store");
    } else if (c.res.ok && !c.res.headers.has("Cache-Control")) {
      c.header("Cache-Control", "public, max-age=86400");
    }
  });
  app.get("/", renderAppHtml);
  app.get("/index.html", renderAppHtml);
  app.use("/*", serveStatic({ root: "./dist/client" }));
  app.get("*", renderAppHtml);
}
