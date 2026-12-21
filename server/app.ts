import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono, type Context } from "hono";
import type { AgentContentInput, MessageContentInput } from "orchajs";

import { appConfig } from "@/config/app";
import { executionResponse } from "@/server/lib/execution-response";
import { applyHtmlMeta, requestOrigin } from "@/server/lib/html-meta";
import {
  apiJson,
  deviceIdFromRequest,
  missingDeviceResponse,
  normalizeDeviceId,
  privateApiHeaders,
} from "@/server/lib/device";
import { apiError, assistant, canAccessSession, ownedSession } from "@/server/lib/orcha-server";
import { resolveDeviceUpload, saveDeviceUpload, UploadError } from "@/server/lib/uploads";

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
  const deviceId = deviceIdFromRequest(c.req.raw);
  if (!deviceId) return missingDeviceResponse();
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
      return apiJson(
        { error: "Provide instructions or attach a file. Instructions may not exceed 20,000 characters." },
        400,
      );
    }
    if (attachmentIds.length > appConfig.maxFilesPerRun) {
      return apiJson({ error: `Attach at most ${appConfig.maxFilesPerRun} files per run.` }, 400);
    }
    const contentItems: MessageContentInput[] = [];
    let firstFileName = "";
    for (const attachmentId of attachmentIds) {
      const { metadata, filePath } = await resolveDeviceUpload(deviceId, attachmentId);
      firstFileName ||= metadata.name;
      contentItems.push({ type: "file", filePath, mimeType: metadata.mimeType });
    }
    if (prompt) contentItems.push({ type: "text", text: prompt });
    const content: AgentContentInput =
      attachmentIds.length === 0 && prompt ? prompt : contentItems;

    const agent = assistant();
    if (sessionId) await ownedSession(sessionId, deviceId);
    const execution = sessionId
      ? agent.resume(sessionId, { content, clientCapabilities: agent.clientTools })
      : agent.run({
          content,
          clientCapabilities: agent.clientTools,
          name:
            prompt.replace(/\s+/g, " ").slice(0, 64) ||
            firstFileName.slice(0, 64) ||
            appConfig.name,
          metadata: { deviceId },
        });
    return executionResponse(execution, agent);
  } catch (error) {
    return apiError(error, "The execution could not be started.");
  }
});

app.post("/api/uploads", async (c) => {
  const deviceId = deviceIdFromRequest(c.req.raw);
  if (!deviceId) return missingDeviceResponse();
  try {
    const formData = await c.req.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return apiJson({ error: "No file provided." }, 400);
    }
    const upload = await saveDeviceUpload(deviceId, file);
    return apiJson({
      id: upload.id,
      name: upload.name,
      mimeType: upload.mimeType,
      size: upload.size,
    });
  } catch (error) {
    return apiJson(
      { error: error instanceof Error ? error.message : "File upload failed." },
      error instanceof UploadError ? error.status : 500,
    );
  }
});

// Image and download links cannot send headers, so this route reads the device ID from the query string.
app.get("/api/uploads/:fileId", async (c) => {
  const deviceId = normalizeDeviceId(c.req.query("deviceId"));
  if (!deviceId) return missingDeviceResponse();
  try {
    const fileId = c.req.param("fileId");
    const { metadata, filePath } = await resolveDeviceUpload(deviceId, fileId);
    const bytes = await readFile(filePath);
    const headers = privateApiHeaders(metadata.mimeType);
    headers.set("Content-Length", String(bytes.byteLength));
    headers.set("Cache-Control", "private, max-age=3600");
    return new Response(bytes, { status: 200, headers });
  } catch (error) {
    return apiJson(
      { error: error instanceof Error ? error.message : "File could not be loaded." },
      error instanceof UploadError ? error.status : 500,
    );
  }
});

app.get("/api/sessions", async (c) => {
  const deviceId = deviceIdFromRequest(c.req.raw);
  if (!deviceId) return missingDeviceResponse();
  try {
    const sessions = await assistant().list({
      page: 1,
      pageSize: 100,
      metadata: { deviceId },
    });
    const items = sessions.items.filter((session) => canAccessSession(session, deviceId));
    return apiJson({ ...sessions, items });
  } catch (error) {
    return apiError(error, "Sessions could not be loaded.");
  }
});

app.get("/api/sessions/:sessionId", async (c) => {
  const deviceId = deviceIdFromRequest(c.req.raw);
  if (!deviceId) return missingDeviceResponse();
  try {
    const sessionId = c.req.param("sessionId");
    await ownedSession(sessionId, deviceId);
    const [historyResult, events] = await Promise.all([
      loadAllHistory(sessionId),
      loadAllEvents(sessionId),
    ]);
    return apiJson({ ...historyResult.snapshot, history: historyResult.items, events });
  } catch (error) {
    return apiError(error, "Session could not be loaded.");
  }
});

app.get("/api/sessions/:sessionId/history", async (c) => {
  const deviceId = deviceIdFromRequest(c.req.raw);
  if (!deviceId) return missingDeviceResponse();
  try {
    const sessionId = c.req.param("sessionId");
    await ownedSession(sessionId, deviceId);
    const page = Math.max(1, Number(c.req.query("page")) || 1);
    const result = await assistant().history(sessionId, { page, pageSize: 100 });
    return apiJson(result);
  } catch (error) {
    return apiError(error, "History could not be loaded.");
  }
});

app.get("/api/sessions/:sessionId/events", async (c) => {
  const deviceId = deviceIdFromRequest(c.req.raw);
  if (!deviceId) return missingDeviceResponse();
  try {
    const sessionId = c.req.param("sessionId");
    await ownedSession(sessionId, deviceId);
    const page = Math.max(1, Number(c.req.query("page")) || 1);
    const throughSequence = Number(c.req.query("throughSequence")) || undefined;
    const result = await assistant().events(sessionId, { page, pageSize: 100, throughSequence });
    return apiJson(result);
  } catch (error) {
    return apiError(error, "Events could not be loaded.");
  }
});

app.get("/api/sessions/:sessionId/subagents/:childSessionId", async (c) => {
  const deviceId = deviceIdFromRequest(c.req.raw);
  if (!deviceId) return missingDeviceResponse();
  try {
    const sessionId = c.req.param("sessionId");
    const childSessionId = c.req.param("childSessionId");
    await ownedSession(sessionId, deviceId);

    const { first, events } = await loadAllSubagentEvents(childSessionId);
    const created = events.find((event) => event.type === "session.created");
    const lineage = (created?.data as { lineage?: { parentSessionId?: string } } | undefined)
      ?.lineage;
    if (lineage?.parentSessionId && lineage.parentSessionId !== sessionId) {
      return apiJson({ error: "Subagent session does not belong to this parent session." }, 403);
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

    return apiJson({
      sessionId: childSessionId,
      agent: first.agent,
      status: derivedStatus,
      events,
    });
  } catch (error) {
    return apiError(error, "Subagent session could not be loaded.");
  }
});

app.post("/api/sessions/:sessionId/tools/:callId", async (c) => {
  const deviceId = deviceIdFromRequest(c.req.raw);
  if (!deviceId) return missingDeviceResponse();
  try {
    const sessionId = c.req.param("sessionId");
    const callId = c.req.param("callId");
    const session = await ownedSession(sessionId, deviceId);
    const pending = session.pendingClientActions.find((item) => item.callId === callId);
    if (!pending) {
      return apiJson({ error: "Pending action not found." }, 404);
    }
    const body = (await c.req.json()) as { output?: unknown };
    if (!body || !("output" in body)) {
      return apiJson({ error: "Action output is required." }, 400);
    }
    const agent = assistant();
    const execution = agent.resume(sessionId, {
      toolResults: [{ callId, output: body.output }],
    });
    return executionResponse(execution, agent);
  } catch (error) {
    return apiError(error, "The action could not be resolved.");
  }
});

const clientRoot = path.resolve(process.cwd(), "dist", "client");
const indexPath = path.join(clientRoot, "index.html");

if (process.env.NODE_ENV === "production" && existsSync(indexPath)) {
  const indexHtml = readFileSync(indexPath, "utf8");
  const renderAppHtml = (c: Context) => {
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
