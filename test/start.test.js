import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { start } from "../src/local.js";
import { createApp } from "../src/emails.js";

test("start the full dashboard in preview mode with no environment credentials", async (t) => {
  const server = start(createApp, 0, ":memory:", {});
  t.after(() => server.close());
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  const response = await fetch(url + "/v1/emails");
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.mode, "preview");
  assert.equal(data.emails.length, 0);
});

test("preview submission and replay leave one message in the HTTP outbox", async (t) => {
  const server = start(createApp, 0, ":memory:", {});
  t.after(() => server.close());
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  const url = origin + "/v1/emails";
  const submit = async () => {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        origin,
        "Content-Type": "application/json",
        "Idempotency-Key": "preview-replay-001",
      },
      body: JSON.stringify({
        mode: "preview",
        from: "team@example.org",
        to: "reader@example.org",
        subject: "Preview only",
        text: "Welcome",
      }),
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  const first = await submit();
  assert.equal(first.status, "previewed");
  assert.deepEqual(await submit(), first);
  const { emails } = await (await fetch(url)).json();
  assert.equal(emails.length, 1);
  assert.equal(emails[0].id, first.id);
  assert.equal(emails[0].status, "previewed");
});
