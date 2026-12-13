# Security

This app is for one trusted user on a private machine. It listens on IPv4 loopback.
Other processes on the same machine can access it. Do not expose the port through a
proxy, port forwarding or a public container mapping. Use one process per database.

Use a secret manager to inject credentials at runtime. Keep local data and backups
private. The SQLite file stores content in plain text. Remove secrets from examples,
screenshots, logs and test fixtures before sharing. Rotate any exposed credential.

For a security issue, use GitHub's private vulnerability reporting on this repository.
Include reproduction steps with synthetic data only. Do not post sensitive details
in public issues.
