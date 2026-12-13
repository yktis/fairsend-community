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
