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
