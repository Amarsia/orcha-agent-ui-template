export type HtmlMetaInput = {
  title: string;
  description: string;
  icon: string;
  origin?: string;
};

const META_BLOCK_RE = /<!--app-meta:start-->[\s\S]*?<!--app-meta:end-->/;

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function resolveAbsoluteUrl(icon: string, origin?: string): string {
  const trimmed = icon.trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (!origin) return "";
  try {
    return new URL(trimmed, origin.endsWith("/") ? origin : `${origin}/`).href;
  } catch {
    return "";
  }
}

function isRasterImage(urlOrPath: string): boolean {
  const clean = urlOrPath.split("?")[0]?.split("#")[0]?.toLowerCase() ?? "";
  return /\.(png|jpe?g|webp|gif|avif)$/.test(clean);
}

export function requestOrigin(req: Request): string {
  const forwardedHost = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const forwardedProto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  if (forwardedHost) {
    const proto = forwardedProto === "http" || forwardedProto === "https" ? forwardedProto : "https";
    return `${proto}://${forwardedHost}`;
  }
  try {
    return new URL(req.url).origin;
  } catch {
    return "";
  }
}

export function renderHtmlMeta({ title, description, icon, origin }: HtmlMetaInput): string {
  const safeTitle = escapeHtml(title);
  const safeDescription = escapeHtml(description);
  const safeIcon = escapeHtml(icon);
  const absoluteImage = resolveAbsoluteUrl(icon, origin);
  const showSocialImage = Boolean(absoluteImage && isRasterImage(absoluteImage));

  const lines = [
    "<!--app-meta:start-->",
    `    <title>${safeTitle}</title>`,
    `    <meta name="description" content="${safeDescription}" />`,
    ...(safeIcon ? [`    <link rel="icon" href="${safeIcon}" />`] : []),
    `    <meta property="og:type" content="website" />`,
    ...(origin ? [`    <meta property="og:url" content="${escapeHtml(origin)}" />`] : []),
    `    <meta property="og:title" content="${safeTitle}" />`,
    `    <meta property="og:description" content="${safeDescription}" />`,
    ...(showSocialImage ? [`    <meta property="og:image" content="${escapeHtml(absoluteImage)}" />`] : []),
    `    <meta name="twitter:card" content="summary" />`,
    `    <meta name="twitter:title" content="${safeTitle}" />`,
    `    <meta name="twitter:description" content="${safeDescription}" />`,
    ...(showSocialImage ? [`    <meta name="twitter:image" content="${escapeHtml(absoluteImage)}" />`] : []),
    "    <!--app-meta:end-->",
  ];

  return lines.join("\n");
}

export function applyHtmlMeta(html: string, meta: HtmlMetaInput): string {
  const block = renderHtmlMeta(meta);
  if (META_BLOCK_RE.test(html)) {
    return html.replace(META_BLOCK_RE, () => block);
  }
  return html.replace("</head>", `  ${block}\n  </head>`);
}
