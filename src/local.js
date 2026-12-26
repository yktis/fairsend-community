import { createServer } from "node:http";
import { readFileSync, mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

export class InputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function check(condition, message, status) {
  if (!condition) throw new InputError(message, status);
}

export function field(value, name, limit) {
  check(
    typeof value === "string" &&
      value.trim() &&
      value.length <= limit &&
      !value.includes("\0"),
    name + " is required (max " + limit + " characters).",
  );
  return value.trim();
}

const assets = new Map([
  ["/", ["index.html", "text/html"]],
  ["/style.css", ["style.css", "text/css"]],
  ["/ui.js", ["ui.js", "text/javascript"]],
]);

async function parseBody(req) {
  check(
    req.headers["content-type"]?.split(";")[0].trim() === "application/json",
    "Expected JSON.",
    415,
  );
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    check(size <= 128 * 1024, "Request too large.", 413);
    chunks.push(chunk);
  }
  let data;
  try {
    // Do not silently replace invalid bytes in text intended for delivery.
    const text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
    data = JSON.parse(text);
  } catch {
    throw new InputError("Malformed JSON.");
  }
  check(
    data && typeof data === "object" && !Array.isArray(data),
    "Expected an object.",
  );
  return data;
}

export function httpServer(app) {
  return createServer({ requestTimeout: 15000 }, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    try {
      const host = "127.0.0.1:" + req.socket.localPort;
      const origin = "http://" + host;
      check(
        req.headers.host === host &&
          (!req.headers.origin || req.headers.origin === origin),
        "Local requests only.",
        403,
      );
      check(
        !req.headers["sec-fetch-site"] ||
          ["none", "same-origin"].includes(req.headers["sec-fetch-site"]),
        "Cross-site request denied.",
        403,
      );
      const { method, url } = req;
      if (url === "/favicon.ico") {
        res.statusCode = 204;
        return res.end();
      }
      if (method === "GET" && assets.has(url)) {
        const [name, mime] = assets.get(url);
        const bytes = readFileSync(new URL("../web/" + name, import.meta.url));
        res.setHeader("Content-Type", mime + "; charset=utf-8");
        return res.end(bytes);
      }
      check(["GET", "POST"].includes(method), "Unsupported method.", 405);
      const body = method === "POST" ? await parseBody(req) : {};
      const result = app.route(method, url, body, req.headers);
      res.end(JSON.stringify(result));
    } catch (err) {
      const known = err instanceof InputError;
      res.statusCode = known ? err.status : 500;
      res.end(
        JSON.stringify({
          error: known ? err.message : "Local operation failed.",
        }),
      );
    }
  });
}

export function start(factory, port, filename, env = process.env) {
  let app;
  let running = false;
  const server = httpServer({ route: (...args) => app.route(...args) });
  server.listen(port, "127.0.0.1", () => {
    // Acquire the port before touching jobs left behind by a previous process.
    if (filename !== ":memory:") {
      process.umask(0o077);
      mkdirSync("data", { recursive: true, mode: 0o700 });
    }
    const db = new DatabaseSync(
      filename === ":memory:" ? filename : "data/" + filename + ".sqlite",
    );
    db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000");
    app = factory(db, env);
    console.log("Open http://127.0.0.1:" + server.address().port);
    // Only one in-flight delivery. A restart never silently retries an uncertain send.
    const timer = setInterval(async () => {
      if (running) return;
      running = true;
      try {
        await app.tick();
      } catch {
        console.error(
          "Worker paused after a storage error. Check the database and restart.",
        );
        return;
      }
      running = false;
    }, 1000);
    server.once("close", () => {
      clearInterval(timer);
      db.close();
    });
  });
  return server;
}
