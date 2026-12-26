import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { httpServer } from "../src/local.js";

test("only loopback, same-origin, bounded JSON requests reach the app", async (t) => {
  const server = httpServer({ route: () => ({ ok: true }) });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port;
  const send = async (body, headers = {}) =>
    (
      await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body,
      })
    ).status;
  assert.equal(await send("{}"), 200);
  assert.equal(await send("{}", { origin: "https://example.org" }), 403);
  assert.equal(await send("{}", { "Content-Type": "text/plain" }), 415);
  assert.equal(await send("[]"), 400);
  assert.equal(await send("{"), 400);
  assert.equal(await send(JSON.stringify({ data: "x".repeat(132000) })), 413);
  const home = await fetch(url);
  assert.equal(home.status, 200);
  assert.match(
    home.headers.get("content-security-policy"),
    /frame-ancestors 'none'/,
  );
  assert.equal(home.headers.get("access-control-allow-origin"), null);
});

test("dashboard, assets and API errors share the local privacy policy", async (t) => {
  const server = httpServer({ route: () => ({ ok: true }) });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port;
  for (const path of ["/", "/ui.js", "/style.css"]) {
    const response = await fetch(url + path);
    assert.equal(response.status, 200);
    assert.ok((await response.text()).length);
    checkHeaders(response.headers);
  }
  const denied = await fetch(url, { headers: { origin: "https://example.org" } });
  assert.equal(denied.status, 403);
  checkHeaders(denied.headers);
  await denied.json();

  function checkHeaders(headers) {
    assert.equal(headers.get("cache-control"), "no-store");
    assert.equal(headers.get("cross-origin-opener-policy"), "same-origin");
    assert.equal(headers.get("cross-origin-resource-policy"), "same-origin");
    assert.equal(headers.get("x-frame-options"), "DENY");
    assert.equal(headers.get("referrer-policy"), "no-referrer");
    assert.equal(headers.get("x-content-type-options"), "nosniff");
    assert.equal(headers.get("permissions-policy"), "camera=(), microphone=(), geolocation=()");
  }
});

test("accept UTF-8 and reject invalid text before routing", async (t) => {
  const received = [];
  const server = httpServer({
    route: (_method, _url, body) => {
      received.push(body);
      return { ok: true };
    },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port;
  const submit = async (body) => {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body,
    });
    await response.json();
    return response.status;
  };
  const text = "Bonjour, مرحبا";
  assert.equal(await submit(JSON.stringify({ text })), 200);
  const invalid = Buffer.concat([
    Buffer.from('{"text":"'),
    Buffer.from([0xff]),
    Buffer.from('"}'),
  ]);
  assert.equal(await submit(invalid), 400);
  assert.deepEqual(received, [{ text }]);
});
