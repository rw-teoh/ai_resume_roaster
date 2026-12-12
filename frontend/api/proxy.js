import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export const config = {
  api: { bodyParser: false, externalResolver: true },
};

function sendJson(response, status, code, error) {
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.end(JSON.stringify({ code, error }));
}

export default async function proxy(request, response) {
  const backendOrigin = process.env.BACKEND_ORIGIN;
  const proxySecret = process.env.API_PROXY_SECRET;
  if (!backendOrigin || !proxySecret || proxySecret.startsWith("replace-with-") || proxySecret.length < 32) {
    sendJson(response, 503, "API_PROXY_NOT_CONFIGURED", "The API proxy is not configured on this deployment.");
    return;
  }

  let origin;
  try {
    origin = new URL(backendOrigin);
  } catch {
    sendJson(response, 503, "API_PROXY_NOT_CONFIGURED", "The API backend origin is invalid.");
    return;
  }
  if (origin.protocol !== "https:" || origin.username || origin.password
      || origin.pathname !== "/" || origin.search || origin.hash) {
    sendJson(response, 503, "API_PROXY_NOT_CONFIGURED", "The API backend origin must be an HTTPS origin.");
    return;
  }

  const incomingUrl = new URL(request.url, "https://vercel.invalid");
  const pathValue = incomingUrl.searchParams.get("path") || "";
  const pathSegments = pathValue.split("/");
  if (!pathValue || pathSegments.some((segment) => segment === "." || segment === "..")) {
    sendJson(response, 400, "INVALID_API_PATH", "The requested API path is invalid.");
    return;
  }

  const target = new URL(`/api/${pathSegments.map(encodeURIComponent).join("/")}`, origin);
  for (const [key, value] of incomingUrl.searchParams) {
    if (key !== "path") target.searchParams.append(key, value);
  }

  const headers = new Headers(request.headers);
  headers.delete("host");
  headers.delete("connection");
  headers.delete("transfer-encoding");
  headers.set("x-api-proxy-secret", proxySecret);
  headers.set("accept-encoding", "identity");

  try {
    const hasBody = !["GET", "HEAD"].includes(request.method);
    const upstream = await fetch(target, {
      method: request.method,
      headers,
      body: hasBody ? request : undefined,
      duplex: hasBody ? "half" : undefined,
      redirect: "manual",
    });

    response.statusCode = upstream.status;
    for (const [name, value] of upstream.headers) {
      if (["connection", "transfer-encoding", "content-length", "content-encoding", "set-cookie"].includes(name.toLowerCase())) continue;
      response.setHeader(name, value);
    }
    const cookies = upstream.headers.getSetCookie?.();
    if (cookies?.length) response.setHeader("Set-Cookie", cookies);
    else if (upstream.headers.get("set-cookie")) response.setHeader("Set-Cookie", upstream.headers.get("set-cookie"));

    if (!upstream.body) {
      response.end();
      return;
    }
    await pipeline(Readable.fromWeb(upstream.body), response);
  } catch (error) {
    console.error("API proxy request failed", { name: error?.name || "Error", code: error?.code || "UNKNOWN" });
    if (response.headersSent) {
      response.destroy();
      return;
    }
    sendJson(response, 502, "BACKEND_UNAVAILABLE", "The API service could not be reached. Please retry.");
  }
}
