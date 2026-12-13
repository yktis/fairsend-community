const $ = (id) => document.getElementById(id);
function el(tag, text, className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}
function notice(text, error = false) {
  $("notice").textContent = text;
  $("notice").className = error ? "error" : "";
}
async function api(path, body, headers = {}) {
  const res = await fetch(
    path,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json", ...headers },
          body: JSON.stringify(body),
        }
      : {},
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}
function empty(title, caption) {
  const box = el("div", "", "empty");
  box.append(
    document.querySelector("nav svg").cloneNode(true),
    el("strong", title),
    el("p", caption),
  );
  $("rows").append(box);
}
function status(text) {
  return el(
    "span",
    text,
    "badge" +
      (["unknown", "missed", "paused", "suppressed"].includes(text)
        ? " warn"
        : ""),
  );
}
let last = "",
  version = 0;
async function refresh() {
  const current = ++version;
  try {
    const data = await api(path);
    const signature = JSON.stringify(data);
    if (current !== version || signature === last) return;
    render(data);
    last = signature;
  } catch {
    notice("Cannot load local data. Check the server and reload.", true);
  }
}
$("filter").onchange = () => {
  last = "";
  refresh();
};

const path = "/v1/emails";
let mode, lastPayload, key;
function render(data) {
  if (mode !== data.mode || (data.sender && data.sender !== $("from").value)) {
    mode = data.mode;
    $("from").readOnly = Boolean(data.sender);
    $("from").value = data.sender || "";
    $("mode").textContent = mode === "preview" ? "Local preview" : "Live SMTP";
    $("submit").textContent =
      mode === "preview" ? "Save preview" : "Send email";
  }
  $("addresses").replaceChildren(
    ...data.suppressions.map((email) => el("li", email)),
  );
  $("blocked").textContent = data.suppressions.length;
  $("rows").replaceChildren();
  for (const email of data.emails) {
    if ($("filter").value && email.status !== $("filter").value) continue;
    const item = el("article"),
      line = el("div", "", "line");
    line.append(el("strong", email.subject), status(email.status));
    item.append(
      line,
      el("small", email.sender + " → " + email.recipient),
      el("p", email.text),
      el(
        "small",
        new Date(email.created_at).toLocaleString() + " · " + email.mode,
      ),
    );
    if (email.status === "unknown")
      item.append(el("p", "Check your SMTP logs before resending."));
    $("rows").append(item);
  }
  if (!$("rows").children.length)
    empty(
      $("filter").value ? "No matches" : "No messages yet",
      "The latest 100 messages appear here.",
    );
}
$("compose").onsubmit = async (event) => {
  event.preventDefault();
  const test = event.submitter?.value === "test";
  const body = {
    from: $("from").value,
    to: $("to").value,
    subject: $("subject").value,
    text: $("text").value,
    mode,
  };
  if (
    !test &&
    mode === "smtp" &&
    !confirm("Send an email to " + body.to + " via SMTP?")
  )
    return;
  const payload = JSON.stringify(body);
  if (payload !== lastPayload) {
    key = crypto.randomUUID();
    lastPayload = payload;
  }
  const buttons = document.querySelectorAll("#compose button");
  buttons.forEach((b) => (b.disabled = true));
  try {
    const result = await api(test ? path + "/test" : path, body, {
      "Idempotency-Key": key,
    });
    if (test) return notice("Valid format. Nothing queued or sent.");
    notice("Message " + result.status + ".");
    $("filter").value = "";
    $("text").value = "";
    $("subject").value = "";
    lastPayload = null;
    await refresh();
  } catch (e) {
    notice(e.message, true);
  } finally {
    buttons.forEach((b) => (b.disabled = false));
  }
};
$("block").onsubmit = async (event) => {
  event.preventDefault();
  const email = $("address").value;
  if (!confirm("Block future emails to " + email + "?")) return;
  try {
    await api("/v1/suppressions", { email });
    $("block").reset();
    notice("Address suppressed.");
    await refresh();
  } catch (e) {
    notice(e.message, true);
  }
};
await refresh();
setInterval(refresh, 4000);
