import { randomUUID } from "node:crypto";
import nodemailer from "nodemailer";
import { check, field, InputError } from "./local.js";
import { renderTextEmail } from "./email-content.js";

function address(value) {
  const email = field(value, "Email address", 254);
  const [local, domain, ...extra] = email.split("@");
  check(
    !extra.length &&
      domain?.includes(".") &&
      local.length <= 64 &&
      /^[a-z\d_+.-]+$/i.test(local) &&
      !local.startsWith(".") &&
      !local.endsWith(".") &&
      !local.includes("..") &&
      domain
        .split(".")
        .every((label) =>
          /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label),
        ),
    "Use one plain email address per field.",
  );
  return local + "@" + domain.toLowerCase();
}

function configure(env, connect) {
  if (env.FAIRSEND_DELIVERY !== "smtp")
    return { mode: "preview", sender: null, transport: null };
  const {
    SMTP_HOST: host,
    SMTP_USER: user,
    SMTP_PASSWORD: pass,
    SMTP_FROM: from,
  } = env;
  const port = Number(env.SMTP_PORT || 465);
  check(
    host && user && pass && from && [465, 587].includes(port),
    "Set all SMTP variables and choose port 465 or 587.",
  );
  return {
    mode: "smtp",
    sender: address(from),
    transport: connect({
      host,
      port,
      secure: port === 465,
      requireTLS: true,
      auth: { user, pass },
      disableFileAccess: true,
      disableUrlAccess: true,
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 30000,
    }),
  };
}

export function createApp(
  db,
  env,
  { connect = nodemailer.createTransport } = {},
) {
  const { mode, sender, transport } = configure(env, connect);
  db.exec(`CREATE TABLE IF NOT EXISTS emails(
    id TEXT PRIMARY KEY, idem TEXT NOT NULL UNIQUE, mode TEXT NOT NULL, sender TEXT NOT NULL,
    recipient TEXT NOT NULL, subject TEXT NOT NULL, text TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS outbox ON emails(status,created_at);
  CREATE TABLE IF NOT EXISTS suppressions(email TEXT PRIMARY KEY);
  UPDATE emails SET status='unknown' WHERE status='sending'`);
  const blocked = db.prepare("SELECT 1 FROM suppressions WHERE email=?");
  const cols = "id,mode,sender,recipient,subject,text,status,created_at";
  function route(method, path, body, headers = {}) {
    if (method === "GET" && path === "/v1/emails") {
      return {
        mode,
        sender,
        emails: db
          .prepare(
            "SELECT " + cols + " FROM emails ORDER BY rowid DESC LIMIT 100",
          )
          .all(),
        suppressions: db
          .prepare("SELECT email FROM suppressions ORDER BY email")
          .all()
          .map((row) => row.email),
      };
    }
    const match = path.match(/^\/v1\/emails\/([a-f0-9-]+)$/);
    if (method === "GET" && match) {
      const row = db
        .prepare("SELECT " + cols + " FROM emails WHERE id=?")
        .get(match[1]);
      check(row, "Email not found.", 404);
      return row;
    }
    if (method === "POST" && path === "/v1/suppressions") {
      const email = address(body.email).toLowerCase();
      db.prepare("INSERT OR IGNORE INTO suppressions VALUES(?)").run(email);
      return { email };
    }
    if (method === "POST" && ["/v1/emails", "/v1/emails/test"].includes(path)) {
      const key = headers["idempotency-key"];
      check(
        typeof key === "string" && /^[\w.:/-]{8,128}$/.test(key),
        "Provide a valid Idempotency-Key.",
      );
      const from = address(body.from),
        to = address(body.to);
      const subject = field(body.subject, "Subject", 200);
      check(!/[\x00-\x1f\x7f]/.test(body.subject), "Subject must be one line.");
      const text = field(body.text, "Message", 32000);
      check(
        body.html === undefined && body.attachments === undefined,
        "Only plain text is supported.",
      );
      if (path.endsWith("/test")) return { status: "validated", sent: false };
      check(
        body.mode === mode,
        "Specify the current delivery mode explicitly.",
        409,
      );
      check(!sender || from === sender, "Sender must match SMTP_FROM.");
      const existing = db.prepare("SELECT * FROM emails WHERE idem=?").get(key);
      if (existing) {
        check(
          existing.mode === mode &&
            existing.sender === from &&
            existing.recipient === to &&
            existing.subject === subject &&
            existing.text === text,
          "This key belongs to a different email.",
          409,
        );
        return { id: existing.id, status: existing.status };
      }
      const id = randomUUID();
      const status = blocked.get(to.toLowerCase())
        ? "suppressed"
        : mode === "preview"
          ? "previewed"
          : "queued";
      db.prepare("INSERT INTO emails VALUES(?,?,?,?,?,?,?,?,?)").run(
        id,
        key,
        mode,
        from,
        to,
        subject,
        text,
        status,
        new Date().toISOString(),
      );
      return { id, status };
    }
    throw new InputError("Unknown route.", 404);
  }
  async function tick() {
    if (!transport) return;
    const job = db
      .prepare(
        `UPDATE emails SET status='sending' WHERE id=(
      SELECT id FROM emails WHERE status='queued' AND mode='smtp' AND sender=? ORDER BY rowid LIMIT 1
    ) RETURNING *`,
      )
      .get(sender);
    if (!job) return;
    let status = "suppressed";
    if (!blocked.get(job.recipient.toLowerCase())) {
      status = "unknown";
      try {
        const info = await transport.sendMail({
          from: job.sender,
          to: job.recipient,
          subject: job.subject,
          text: job.text,
          html: renderTextEmail(job.text),
        });
        if (info.accepted?.length) status = "sent";
      } catch {
        // An interrupted SMTP exchange can still result in delivery. Never replay automatically.
      }
    }
    db.prepare("UPDATE emails SET status=? WHERE id=?").run(status, job.id);
  }
  return { route, tick };
}
