import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";

const COOKIE = "orcha_agent_visitor";
const LEGACY_COOKIE = "__Host-orcha_agent_visitor";
const VISITOR_HEADER = "x-orcha-visitor-id";
const MAX_AGE = 60 * 60 * 24 * 365;
const UUID = /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i;

const FALLBACK_KEY = randomBytes(32).toString("hex");

function secret(): string {
  const value = process.env.VISITOR_COOKIE_SECRET?.trim();
  if (value && value.length >= 32) return value;
  if (value) return createHash("sha256").update(value).digest("hex");
  const projectKey = process.env.AMARSIA_PROJECT_KEY?.trim();
  if (projectKey) {
    return createHmac("sha256", "orcha-agent-ui-visitor-v1").update(projectKey).digest("hex");
  }
  return FALLBACK_KEY;
}

function sign(id: string): string {
  return createHmac("sha256", secret()).update(id).digest("base64url");
}

function verifyToken(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  const [id, signature] = trimmed.split(".");
  if (!id || !signature || !UUID.test(id)) return undefined;
  const expected = Buffer.from(sign(id));
  const received = Buffer.from(signature);
  return expected.length === received.length && timingSafeEqual(expected, received) ? id : undefined;
}

function readCookie(header: string | null, name: string) {
  return header
    ?.split(";")
    .map((part) => part.trim().split("="))
    .find(([key]) => key === name)
    ?.slice(1)
    .join("=");
}

function isHttpsRequest(request: Request): boolean {
  const forwardedProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  if (forwardedProto) return forwardedProto === "https";
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return false;
  }
}

export type VisitorIdentity = {
  id: string;
  token: string;
  cookie?: string;
};

const requestVisitors = new WeakMap<Request, VisitorIdentity>();

export function resolveVisitor(request: Request): VisitorIdentity {
  const cached = requestVisitors.get(request);
  if (cached) return cached;

  const cookieHeader = request.headers.get("cookie");
  const rawCookie = readCookie(cookieHeader, COOKIE) ?? readCookie(cookieHeader, LEGACY_COOKIE);
  const decodedCookie = rawCookie ? decodeURIComponent(rawCookie) : "";
  const cookieId = UUID.test(decodedCookie) ? decodedCookie : verifyToken(decodedCookie);

  if (cookieId) {
    const resolved: VisitorIdentity = { id: cookieId, token: `${cookieId}.${sign(cookieId)}` };
    requestVisitors.set(request, resolved);
    return resolved;
  }

  const headerId = verifyToken(request.headers.get(VISITOR_HEADER));
  const https = isHttpsRequest(request);
  const attributes = https
    ? "; SameSite=None; Secure; Partitioned"
    : "; SameSite=Lax";

  if (headerId) {
    const resolved: VisitorIdentity = {
      id: headerId,
      token: `${headerId}.${sign(headerId)}`,
      cookie: `${COOKIE}=${encodeURIComponent(headerId)}; Path=/; HttpOnly; Max-Age=${MAX_AGE}${attributes}`,
    };
    requestVisitors.set(request, resolved);
    return resolved;
  }

  const id = randomUUID();
  const created: VisitorIdentity = {
    id,
    token: `${id}.${sign(id)}`,
    cookie: `${COOKIE}=${encodeURIComponent(id)}; Path=/; HttpOnly; Max-Age=${MAX_AGE}${attributes}`,
  };
  requestVisitors.set(request, created);
  return created;
}

export function responseHeaders(visitorOrCookie?: VisitorIdentity | string) {
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  if (typeof visitorOrCookie === "string") {
    headers.set("Set-Cookie", visitorOrCookie);
  } else if (visitorOrCookie) {
    if (visitorOrCookie.cookie) headers.set("Set-Cookie", visitorOrCookie.cookie);
    headers.set("X-Orcha-Visitor-Id", visitorOrCookie.token);
  }
  return headers;
}
