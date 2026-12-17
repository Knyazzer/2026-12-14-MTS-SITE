import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { accountLinkPath, accountTokenPattern } from "./account-contract.mjs";

export const participantMailBanner = fileURLToPath(new URL("./public/participant-code.jpg", import.meta.url));
const wide = "/mail/fonts/mts-wide-medium.woff2";
const compact = "/mail/fonts/mts-compact-regular.woff2";
export const participantMailFonts = {
  [wide]: "../assets/fonts/MTSWide-Medium.woff2",
  [compact]: "../assets/fonts/MTSCompact-Regular.woff2",
};
const copy = {
  register: ["Подтверди почту для Радио МТС",
    "Открой ссылку, чтобы подтвердить рабочую почту и придумать пароль из 6 цифр для входа в Радио МТС."],
  recovery: ["Восстановление доступа к Радио МТС",
    "Войди по одноразовой ссылке и сохрани текущий пароль или задай новый пароль из 6 цифр."],
  changed: ["Пароль Радио МТС изменён",
    "Пароль для Радио МТС изменён. В следующий раз войди с новым паролем."],
};
const expiry = new Intl.DateTimeFormat("ru-RU", {
  dateStyle: "long", timeStyle: "short", timeZone: "Europe/Moscow",
});
const escape = (value) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export function participantMail(message, origin) {
  const { template, token, expires, quickToken, quickExpires } = message;
  if (!Object.hasOwn(copy, template)) throw new TypeError("Неизвестный шаблон письма");
  const url = new URL(origin);
  if (url.origin !== origin || (url.protocol !== "https:" &&
      !(url.protocol === "http:" && url.hostname === "127.0.0.1")))
    throw new TypeError("Некорректный адрес ссылки");
  const actions = template === "register" ? [["Подтвердить почту", token, expires]]
    : template === "recovery" ? [["Войти без пароля", quickToken, quickExpires], ["Сменить пароль", token, expires]] : [];
  const links = actions.map(([label, secret, until]) => {
    if (typeof secret !== "string" || !accountTokenPattern.test(secret) || !Number.isSafeInteger(until))
      throw new TypeError("Некорректная ссылка");
    return { label, href: origin + accountLinkPath + "#token=" + secret, until: expiry.format(until) + " МСК" };
  });
  const [subject, description] = template === "register" && message.invitation
    ? [copy.register[0], "Подтверди рабочую почту, заполни анкету и придумай пароль из 6 цифр для входа в Радио МТС."]
    : copy[template];
  const notice = template === "changed"
    ? "Если это сделал кто-то другой, восстанови доступ через сайт и обратись в техническую поддержку."
    : "Если запрос не твой, просто проигнорируй это письмо.";
  const cid = `participant-mail-${randomUUID()}@radio-mts`;
  const fontOrigin = url.protocol === "https:" ? escape(origin) : "";
  const fonts = fontOrigin ? `<!--[if !mso]><!--><style>
    @font-face { font-family: 'MTS Wide'; src: url('${fontOrigin}${wide}') format('woff2'); font-weight: 500; }
    @font-face { font-family: 'MTS Compact'; src: url('${fontOrigin}${compact}') format('woff2'); font-weight: 400; }
  </style><!--<![endif]-->` : "";
  return {
    subject,
    text: ["Новогодняя распаковка", description,
      ...links.map(({ label, href, until }) => `${label}: ${href}\nСсылка действует до\u00a0${until}.`), notice].join("\n\n"),
    html: `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${subject}</title>${fonts}</head>
<body style="margin:0;padding:0;background-color:#eeebfb;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#eeebfb">
<tr><td align="center" style="padding:24px 12px;">
<!--[if mso]><table role="presentation" width="560" cellspacing="0" cellpadding="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#fff"
 style="max-width:560px;border-radius:24px;overflow:hidden;">
<tr><td bgcolor="#c5bdf4"><img src="cid:${cid}" width="560" height="216" alt=""
 style="display:block;width:100%;max-width:560px;height:auto;border:0;"></td></tr>
<tr><td align="center" style="padding:32px 16px 36px;color:#1d2023;font-family:'MTS Compact',Arial,sans-serif;">
<h1 style="margin:0;font:500 30px/34px 'MTS Wide',Arial,sans-serif;text-transform:uppercase;">Новогодняя<br>распаковка</h1>
<p style="margin:24px 0 16px;font-size:17px;line-height:24px;">${description}</p>
${links.map(({ label, href, until }) => `
<table role="presentation" align="center" cellspacing="0" cellpadding="0" border="0">
<tr><td align="center" bgcolor="#e30613" style="border-radius:16px;mso-padding-alt:14px 24px;">
<a href="${escape(href)}" style="display:inline-block;padding:14px 24px;color:#fff;font-weight:700;font-size:16px;line-height:22px;text-decoration:none;">${label}</a>
</td></tr></table>
<p style="margin:8px 0 16px;color:#53566a;font-size:14px;line-height:20px;">Ссылка действует до\u00a0${until}.</p>
${message.invitation ? `<p style="margin:8px 0 16px;font-size:14px;line-height:20px;">
Если кнопка не открывается, скопируй ссылку в адресную строку браузера.<br>
<span style="word-break:break-all;overflow-wrap:anywhere;">${escape(href)}</span></p>` : ""}
`).join("")}
<p style="margin:14px 0 0;color:#53566a;font-size:14px;line-height:20px;">${notice}</p>
</td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body></html>`,
    attachments: [{
      filename: "radiomts.jpg", path: participantMailBanner, contentType: "image/jpeg",
      contentDisposition: "inline", cid,
    }],
  };
}
