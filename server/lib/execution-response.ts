import type { AgentRuntime, Execution, SessionEvent } from "orchajs";
import { responseHeaders, type VisitorIdentity } from "@/server/lib/visitor";

const encoder = new TextEncoder();

async function readEventsAfter(
  agent: AgentRuntime,
  sessionId: string,
  afterSequence: number,
): Promise<SessionEvent[]> {
  const first = await agent.events(sessionId, { page: 1, pageSize: 100 });
  const events = [...first.events];
  let page = 1;
  let hasMore = first.hasMore;
  while (hasMore && page < 10) {
    page += 1;
    const next = await agent.events(sessionId, {
      page,
      pageSize: 100,
      throughSequence: first.throughSequence,
    });
    events.push(...next.events);
    hasMore = next.hasMore;
  }
  return events.filter((event) => event.sequence > afterSequence);
}

export function executionResponse(
  execution: Execution,
  agent: AgentRuntime,
  visitor?: VisitorIdentity | string,
) {
  let closed = false;
  let lastSequence = 0;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (value: unknown) => {
        if (!closed) controller.enqueue(encoder.encode(`${JSON.stringify(value)}\n`));
      };

      const syncDeltaEvents = async () => {
        try {
          const fresh = await readEventsAfter(agent, execution.sessionId, lastSequence);
          if (fresh.length > 0) {
            lastSequence = fresh[fresh.length - 1].sequence;
            write({ type: "events", events: fresh });
          }
        } catch {
          // Session events may not be persisted yet at the very start of a run
        }
      };

      write({ type: "session", sessionId: execution.sessionId });

      const pollTimer = setInterval(() => {
        void syncDeltaEvents();
      }, 1000);

      void (async () => {
        try {
          for await (const snapshot of execution.stream) {
            write({ type: "snapshot", snapshot });
          }
          const result = await execution.result;
          clearInterval(pollTimer);
          await syncDeltaEvents();
          try {
            const session = await agent.get(execution.sessionId);
            write({ type: "session_snapshot", snapshot: session });
          } catch {
            // Fall back to result metadata if snapshot read fails
          }
          write({ type: "result", result });
        } catch (error) {
          clearInterval(pollTimer);
          await syncDeltaEvents();
          write({
            type: "error",
            error: error instanceof Error ? error.message : "Execution failed.",
          });
        } finally {
          clearInterval(pollTimer);
          if (!closed) controller.close();
        }
      })();
    },
    cancel() {
      closed = true;
    },
  });

  const headers = responseHeaders(visitor);
  headers.set("Content-Type", "application/x-ndjson; charset=utf-8");
  headers.set("Cache-Control", "no-cache, no-store, no-transform");
  headers.set("X-Accel-Buffering", "no");
  headers.set("Connection", "keep-alive");
  return new Response(stream, { headers });
}
