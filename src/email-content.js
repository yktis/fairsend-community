const escapeHtml = (text) =>
  text.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ],
  );

/** Add a safe HTML alternative to plain text. */
function linkedText(text) {
  let previous = 0,
    content = "";
  for (const match of text.matchAll(/https?:\/\/[^\s<>"']+/g)) {
    const start = match.index,
      raw = match[0],
      url = raw.replace(/[.,;!?)]+$/, "");
    content += escapeHtml(text.slice(previous, start));
    content +=
      '<a href="' +
      escapeHtml(url) +
      '">' +
      escapeHtml(url) +
      "</a>" +
      escapeHtml(raw.slice(url.length));
    previous = start + raw.length;
  }
  content += escapeHtml(text.slice(previous));
  return content;
}

export function renderTextEmail(text) {
  return (
    '<!doctype html><html lang="en"><head><meta charset="UTF-8"></head><body style="font-family:Arial,sans-serif;color:#202124;line-height:1.7"><div style="max-width:600px;margin:24px auto;padding:20px;white-space:pre-wrap">' +
    linkedText(text) +
    "</div></body></html>"
  );
}
