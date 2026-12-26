import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import nodemailer from "nodemailer";
import { createApp } from "../src/emails.js";
import { renderTextEmail } from "../src/email-content.js";

const from = "team@example.org",
  to = "reader@example.org",
  path = "/v1/emails";
function smtp() {
  return {
    FAIRSEND_DELIVERY: "smtp",
    SMTP_HOST: "smtp.example.org",
    SMTP_USER: from,
    SMTP_PASSWORD: randomUUID(),
    SMTP_FROM: from,
  };
}
function setup(env = {}, sendMail) {
  const db = new DatabaseSync(":memory:");
  let config;
  const options = {
    connect: (opts) => {
      config = opts;
      return { sendMail };
    },
  };
  const app = createApp(db, env, options);
  const submit = (body = {}, key = "example-001", url = path) =>
    app.route(
      "POST",
      url,
      {
        mode: env.FAIRSEND_DELIVERY ?? "preview",
        from,
        to,
        subject: "Welcome",
        text: "Hello",
        ...body,
      },
      { "idempotency-key": key },
    );
  const list = () => app.route("GET", path).emails;
  return { db, app, submit, list, options, config };
}
test("test route validates without persisting or sending", () => {
  const { submit, list } = setup(smtp());
  assert.deepEqual(submit({}, "example-001", path + "/test"), {
    status: "validated",
    sent: false,
  });
  assert.equal(list().length, 0);
  assert.throws(() => submit({}, "short"));
  assert.throws(() => submit({ to: "a@example.org,b@example.org" }));
  assert.throws(() => submit({ subject: "test\r\nBCC: a@example.org" }));
  assert.throws(() => submit({ from: to }));
  assert.throws(() => submit({ mode: "preview" }));
  assert.throws(() => submit({ html: "<b>test</b>" }));
});
test("replays return the original message, conflicting keys fail", () => {
  const { submit, app, list } = setup();
  const first = submit();
  assert.equal(first.status, "previewed");
  assert.deepEqual(submit(), first);
  assert.throws(() => submit({ text: "Different" }), { status: 409 });
  assert.equal(list().length, 1);
  assert.equal(app.route("GET", path + "/" + first.id).text, "Hello");
});
test("previews cannot become live after a restart", async () => {
  const { submit, db, list } = setup();
  submit();
  let sends = 0;
  await createApp(db, smtp(), {
    connect: () => ({
      sendMail: () => {
        sends++;
      },
    }),
  }).tick();
  assert.equal(sends, 0);
  assert.equal(list()[0].status, "previewed");
});
test("SMTP sends once with escaped HTML and TLS", async () => {
  const sent = [];
  const { submit, config, app, list } = setup(smtp(), async (message) => {
    sent.push(message);
    return { accepted: [to] };
  });
  assert.ok(config.requireTLS && config.secure);
  assert.equal(submit({ text: "<hey>" }).status, "queued");
  await Promise.all([app.tick(), app.tick()]);
  assert.equal(sent.length, 1);
  assert.match(sent[0].html, /&lt;hey&gt;/);
  assert.equal(list()[0].status, "sent");
  assert.ok(!JSON.stringify(list()).includes(config.auth.pass));
});
test("Nodemailer builds both message formats without an SMTP connection", async (t) => {
  const transport = nodemailer.createTransport({
    streamTransport: true,
    buffer: true,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  let output;
  const { app, submit, db } = setup(smtp(), async (message) => {
    output = await transport.sendMail(message);
    return { accepted: output.envelope.to };
  });
  t.after(() => db.close());
  submit({ text: "Hello <reader>" });
  await app.tick();
  assert.deepEqual(output.envelope.to, [to]);
  assert.equal(output.envelope.from, from);
  const mime = output.message.toString();
  assert.match(mime, /Content-Type: multipart\/alternative/i);
  assert.match(mime, /Content-Type: text\/plain/i);
  assert.match(mime, /Content-Type: text\/html/i);
  assert.match(mime, /Subject: Welcome/);
});

test("suppression also protects queued messages", async () => {
  const { submit, app, list } = setup(smtp());
  submit();
  app.route("POST", "/v1/suppressions", { email: to.toUpperCase() });
  await app.tick();
  assert.equal(list()[0].status, "suppressed");
  assert.equal(submit({}, "example-002").status, "suppressed");
});
test("ambiguous attempts and interrupted sends are never retried", async () => {
  let count = 0;
  const env = smtp();
  const { submit, app, db, list, options } = setup(env, async () => {
    count++;
    throw Error();
  });
  submit();
  await app.tick();
  await app.tick();
  assert.equal(list()[0].status, "unknown");
  db.exec("UPDATE emails SET status='sending'");
  await createApp(db, env, options).tick();
  assert.equal(list()[0].status, "unknown");
  assert.equal(count, 1);
});
test("only http links are added and dangerous markup stays text", () => {
  const html = renderTextEmail(
    "<script> https://example.org/?a=1&b=2. javascript:alert(1)",
  );
  assert.ok(!html.includes("<script>"));
  assert.match(html, /href="https:\/\/example.org\/\?a=1&amp;b=2"/);
  assert.equal(html.match(/<a /g).length, 1);
});
