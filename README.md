# FairSend Community

A transactional email API and outbox that run on your machine. Validate messages, preview them locally, and opt into delivery through your own SMTP server.

![FairSend running with sample content](docs/dashboard.png)

## Run locally

Use Node.js 22.18 or later with built-in SQLite. No account or credentials are needed for preview.

```sh
git clone https://github.com/yktis/fairsend-community.git
cd fairsend-community
npm ci
npm test
npm start
```

Open [127.0.0.1:4320](http://127.0.0.1:4320). Enter two example addresses, a subject and plain text. **Validate only** checks the request without saving it. **Save preview** adds the email to your local outbox.

Select **Try an invitation** to load a sample, then **Validate only**. Expand **Test with the local API** to inspect the current JSON body. Filter recent messages by address, subject and status. The theme button cycles through system, dark and light modes.

**For a single trusted user.** The local API has no login. Keep it on loopback, use one process per database and protect the unencrypted `data/` directory. Read [SECURITY.md](SECURITY.md) before enabling delivery.

## Try the API

```sh
curl http://127.0.0.1:4320/v1/emails \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: workshop-001' \
  -d '{"mode":"preview","from":"team@example.org","to":"reader@example.org","subject":"Welcome","text":"Your seat is reserved."}'
```

| Route                   | Purpose                                                                           |
| ----------------------- | --------------------------------------------------------------------------------- |
| `POST /v1/emails/test`  | Validate syntax and the idempotency key without saving or sending                 |
| `POST /v1/emails`       | Save a preview or queue SMTP delivery. The explicit `mode` must match the server  |
| `GET /v1/emails`        | Read the latest 100 emails, suppression list, delivery mode and configured sender |
| `GET /v1/emails/{id}`   | Retrieve one message and its status                                               |
| `POST /v1/suppressions` | Block an address using JSON such as `{"email":"reader@example.org"}`              |

Use one plain address per field, a single-line subject and a plain text body. The SMTP worker generates an escaped HTML alternative with clickable HTTP links. Attachments and caller-supplied HTML are unsupported.

Both email POST routes require an `Idempotency-Key` of 8 to 128 letters, numbers or characters from `_.:/-`. Use one key per logical email. An unchanged retry returns the original ID and status. Reusing a key for different content returns HTTP 409.

## Enable SMTP

Inject these environment variables through a secret manager and restart the server.

| Variable                     | Value                                                       |
| ---------------------------- | ----------------------------------------------------------- |
| `FAIRSEND_DELIVERY`          | Set to `smtp` to enable delivery                            |
| `SMTP_HOST`                  | Your SMTP hostname                                          |
| `SMTP_PORT`                  | 465 for implicit TLS (default) or 587 for required STARTTLS |
| `SMTP_USER`, `SMTP_PASSWORD` | Credentials for your provider                               |
| `SMTP_FROM`                  | The single permitted sender address                         |

Use `"mode":"smtp"` in live requests. Existing previews never become live messages. Queued SMTP jobs resume when the worker runs with the matching sender. Suppressions persist across restarts and are checked again before sending.

**Sent** means the SMTP server accepted the email. Inbox placement is unverified. An interrupted or unconfirmed attempt becomes **unknown** and is never retried automatically. Check provider logs before submitting a new send.

This standalone edition adapts FairSend's text rendering and idempotency rules for a single local outbox. Hosted billing, campaigns, tracking, bounce processing and tenant management are excluded.

## License

Copyright 2026 Yktis. Licensed under [GNU AGPL version 3](LICENSE) (AGPL-3.0-only).
