const DEVICE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The browser creates a random device ID once and sends it as `X-Device-Id`.
 * Sessions and uploads are scoped to this ID. It identifies a browser; it is not a credential.
 */
export function normalizeDeviceId(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && DEVICE_ID_PATTERN.test(trimmed) ? trimmed.toLowerCase() : undefined;
}

export function deviceIdFromRequest(request: Request): string | undefined {
  return normalizeDeviceId(request.headers.get("X-Device-Id"));
}

/** Upload URLs are used by `<img>` and `<a>`, which cannot send headers, so the device ID travels as a query parameter. */
export function uploadPath(fileId: string, deviceId: string): string {
  return `/api/uploads/${encodeURIComponent(fileId)}?deviceId=${encodeURIComponent(deviceId)}`;
}

export function privateApiHeaders(contentType?: string): Headers {
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  if (contentType) headers.set("Content-Type", contentType);
  return headers;
}

export function apiJson(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: privateApiHeaders() });
}

export function missingDeviceResponse(): Response {
  return apiJson({ error: "A device ID is required." }, 400);
}
