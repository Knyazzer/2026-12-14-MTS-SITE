import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const bannerPath = fileURLToPath(new URL("./public/participant-code.jpg", import.meta.url));
const wide = "/mail/fonts/mts-wide-medium.woff2";
const compact = "/mail/fonts/mts-compact-regular.woff2";
export const participantMailFonts = {
  [wide]: "../assets/fonts/MTSWide-Medium.woff2",
  [compact]: "../assets/fonts/MTSCompact-Regular.woff2",
};

export function participantCodeMail(code, publicOrigin) {
  if (!/^\d{6}$/.test(code)) throw new TypeError("Ожидается шестизначный код входа");
  const bannerCid = `participant-code-${randomUUID()}@radio-mts`;
  const fontOrigin = publicOrigin ? new URL(publicOrigin).origin : "";
  const fontStyles = fontOrigin ? `
  <!--[if !mso]><!-->
  <style>
    @font-face {
      font-family: 'MTS Wide';
      src: url('${fontOrigin}${wide}') format('woff2');
      font-weight: 500;
    }
    @font-face {
      font-family: 'MTS Compact';
      src: url('${fontOrigin}${compact}') format('woff2');
      font-weight: 400;
    }
  </style>
  <!--<![endif]-->` : "";
  return {
    subject: "Код входа в «Новогоднюю распаковку»",
    text: `Новогодняя распаковка

Твой код для входа
${code}

Код действителен 10 минут.`,
    html: `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Новогодняя распаковка</title>${fontStyles}
  <!--[if mso]><style>.mail-copy, .mail-title, .mail-code { font-family: Arial, sans-serif !important; }</style><![endif]-->
</head>
<body style="margin:0;padding:0;background-color:#eeebfb;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#eeebfb">
    <tr>
      <td align="center" style="padding:24px 12px;">
        <!--[if mso]><table role="presentation" width="560" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#ffffff"
          style="max-width:560px;border-radius:24px;border-collapse:separate;overflow:hidden;">
          <tr>
            <td bgcolor="#c5bdf4" style="font-size:0;line-height:0;border-radius:24px 24px 0 0;">
              <img src="cid:${bannerCid}" width="560" height="216" alt=""
                style="display:block;width:100%;max-width:560px;height:auto;border:0;border-radius:24px 24px 0 0;">
            </td>
          </tr>
          <tr>
            <td class="mail-copy" align="center" style="padding:32px 16px 36px;color:#1d2023;font-family:'MTS Compact',Arial,sans-serif;">
              <h1 class="mail-title" style="margin:0;font-family:'MTS Wide',Arial,sans-serif;font-size:30px;line-height:34px;font-weight:500;letter-spacing:-0.5px;text-transform:uppercase;">
                Новогодняя<br>распаковка
              </h1>
              <p style="margin:24px 0 12px;font-size:17px;line-height:24px;">Твой код для входа</p>
              <table role="presentation" align="center" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td class="mail-code" align="center" dir="ltr" bgcolor="#eeebfb"
                    style="padding:12px 22px 12px 28px;border-radius:16px;color:#2b3fd6;font-family:'MTS Wide',Arial,sans-serif;font-size:36px;line-height:44px;font-weight:500;letter-spacing:6px;">${code}</td>
                </tr>
              </table>
              <p style="margin:14px 0 0;color:#53566a;font-size:14px;line-height:20px;">Код действителен 10 минут.</p>
            </td>
          </tr>
        </table>
        <!--[if mso]></td></tr></table><![endif]-->
      </td>
    </tr>
  </table>
</body>
</html>`,
    attachments: [{
      filename: "participant-code.jpg",
      path: bannerPath,
      contentType: "image/jpeg",
      contentDisposition: "inline",
      cid: bannerCid,
    }],
  };
}
