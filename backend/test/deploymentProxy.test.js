import assert from "node:assert/strict";
import { once } from "node:events";
import { PassThrough, Readable } from "node:stream";
import test from "node:test";
import proxy from "../../frontend/api/proxy.js";

function responseSink() {
  const response = new PassThrough();
  response.headers = {};
  response.setHeader = (name, value) => { response.headers[name.toLowerCase()] = value; };
  response.statusCode = 200;
  return response;
}

test("Vercel proxy forwards API path, query, cookies, body, secret, and response cookies", async (t) => {
  const previous = {
    backend: process.env.BACKEND_ORIGIN,
    secret: process.env.API_PROXY_SECRET,
    fetch: globalThis.fetch,
  };
  process.env.BACKEND_ORIGIN = "https://api.example.test";
  process.env.API_PROXY_SECRET = "t".repeat(48);
  let upstreamRequest;
  globalThis.fetch = async (url, options) => {
    const bodyChunks = [];
    for await (const chunk of options.body) bodyChunks.push(Buffer.from(chunk));
    upstreamRequest = { url: new URL(url), options, body: Buffer.concat(bodyChunks).toString() };
    return new Response("ok", {
      status: 201,
      headers: { "content-type": "application/json", "set-cookie": "refresh=opaque; HttpOnly" },
    });
  };
  t.after(() => {
    if (previous.backend === undefined) delete process.env.BACKEND_ORIGIN;
    else process.env.BACKEND_ORIGIN = previous.backend;
    if (previous.secret === undefined) delete process.env.API_PROXY_SECRET;
    else process.env.API_PROXY_SECRET = previous.secret;
    globalThis.fetch = previous.fetch;
  });

  const request = Readable.from([Buffer.from("payload")]);
  request.url = "/api/proxy?path=resumes%2Fanalyze&heat=medium";
  request.method = "POST";
  request.headers = {
    host: "localhost:3000",
    cookie: "csrf=token",
    "content-type": "application/octet-stream",
  };
  const response = responseSink();
  const completed = once(response, "finish");
  await proxy(request, response);
  await completed;

  assert.equal(upstreamRequest.url.origin, "https://api.example.test");
  assert.equal(upstreamRequest.url.pathname, "/api/resumes/analyze");
  assert.equal(upstreamRequest.url.searchParams.get("heat"), "medium");
  assert.equal(upstreamRequest.options.headers.get("cookie"), "csrf=token");
  assert.equal(upstreamRequest.options.headers.get("x-api-proxy-secret"), "t".repeat(48));
  assert.equal(upstreamRequest.body, "payload");
  assert.ok(response.headers["set-cookie"].some((cookie) => /refresh=opaque/u.test(cookie)));
  assert.equal(response.statusCode, 201);
  assert.equal(response.read().toString(), "ok");
});

test("Vercel proxy rejects dot-segment API paths before contacting the backend", async (t) => {
  const previous = {
    backend: process.env.BACKEND_ORIGIN,
    secret: process.env.API_PROXY_SECRET,
  };
  process.env.BACKEND_ORIGIN = "https://api.example.test";
  process.env.API_PROXY_SECRET = "t".repeat(48);
  t.after(() => {
    if (previous.backend === undefined) delete process.env.BACKEND_ORIGIN;
    else process.env.BACKEND_ORIGIN = previous.backend;
    if (previous.secret === undefined) delete process.env.API_PROXY_SECRET;
    else process.env.API_PROXY_SECRET = previous.secret;
  });
  const response = responseSink();
  const request = Readable.from([]);
  request.url = "/api/proxy?path=resumes%2F..%2Fauth";
  request.method = "GET";
  request.headers = {};
  await proxy(request, response);
  assert.equal(response.statusCode, 400);
  assert.match(response.read().toString(), /INVALID_API_PATH/u);
});
