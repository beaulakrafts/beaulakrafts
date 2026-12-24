// The designed version of the customer emails. Email apps ignore style sheets and web
// fonts, so this uses tables, inline styles and Georgia in place of the shop's serif.
export type EmailDesign = {
  heading: string;
  intro: string[];
  rows: { label: string; value: string; strong?: boolean; photo?: string | null }[];
  button?: { label: string; url: string };
  notes: string[];
  orderNumber?: string;
  // A sign-in code, shown large.
  code?: string;
  // Shown after the subject in the inbox list.
  preview: string;
};

const PLUM = "#4a2e2b", CREAM = "#fbf6ef", LINE = "#e6d9cb", GOLD = "#4a2e2b", TEXT = "#2e2321", MUTED = "#6b6468";
// Email apps can't show SVG, so this is a picture of the BK mark in white and amber.
const LOGO = "https://beaulakrafts.com/images/logo-email.png";
const SERIF = "Georgia,'Times New Roman',serif", SANS = "Arial,Helvetica,sans-serif";

export function escapeHtml(text: string) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const paragraph = (text: string, color = TEXT) =>
  `<p style="margin:0 0 14px;font:15px/1.6 ${SANS};color:${color}">${escapeHtml(text)}</p>`;

export function emailHtml({ heading, intro, rows, button, notes, orderNumber, code, preview }: EmailDesign) {
  const lines = rows.map(({ label, value, strong, photo }) => {
    const style = `padding:10px 0;border-top:1px solid ${LINE};font:${strong ? "bold 16px" : "15px"}/1.5 ${SANS};color:${strong ? PLUM : TEXT}`;
    // The name sits beside the photo, so the photo needs no words of its own.
    const name = photo
      ? `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td width="72" style="padding-right:14px"><img src="${escapeHtml(photo)}" alt="" width="72" style="display:block;width:72px;height:auto;border:0"></td><td style="font:15px/1.5 ${SANS};color:${TEXT}">${escapeHtml(label)}</td></tr></table>`
      : escapeHtml(label);
    if (!value) return `<tr><td colspan="2" style="${style}">${name}</td></tr>`;
    return `<tr><td style="${style}">${name}</td><td align="right" style="${style};padding-left:16px;word-break:break-word">${escapeHtml(value)}</td></tr>`;
  }).join("");
  const order = orderNumber ? `<p style="margin:22px 0 8px;font:bold 13px/1.5 ${SANS};color:${GOLD}">Order ${escapeHtml(orderNumber)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-bottom:1px solid ${LINE}">${lines}</table>` : "";
  const codeBox = code ? `<p style="margin:22px 0;padding:18px 10px;background:${CREAM};border:1px solid ${LINE};font:bold 32px/1.2 ${SANS};letter-spacing:8px;text-align:center;color:${PLUM}">${escapeHtml(code)}</p>` : "";
  const link = button ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:26px 0"><tr><td bgcolor="${PLUM}" style="background:${PLUM}"><a href="${escapeHtml(button.url)}" style="display:inline-block;padding:14px 26px;font:bold 14px/1 ${SANS};color:#ffffff;text-decoration:none">${escapeHtml(button.label)}</a></td></tr></table>` : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(heading)}</title></head>
<body style="margin:0;padding:0;background:${CREAM}">
<div style="display:none;max-height:0;overflow:hidden">${escapeHtml(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${CREAM}" style="background:${CREAM}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="max-width:560px;background:#ffffff;border:1px solid ${LINE}">
<tr><td align="center" bgcolor="${PLUM}" style="padding:26px 20px;background:${PLUM}"><a href="https://beaulakrafts.com" style="font:bold 28px/1 ${SANS};color:#ffffff;text-decoration:none"><img src="${LOGO}" alt="" width="26" height="26" style="width:26px;height:26px;margin-right:10px;border:0;vertical-align:middle"><span style="vertical-align:middle">BeaulaKrafts</span></a></td></tr>
<tr><td style="padding:32px 28px 12px">
<h1 style="margin:0 0 18px;font:normal 26px/1.3 ${SERIF};color:${PLUM}">${escapeHtml(heading)}</h1>
${intro.map((text) => paragraph(text)).join("\n")}
${order}${codeBox}
${link}
${notes.map((text) => paragraph(text, MUTED)).join("\n")}
</td></tr></table>
</td></tr></table>
</body></html>`;
}
