import assert from "node:assert/strict";
import { test } from "node:test";
import { createUniSenderTransport } from "./unisender.mjs";

const smtp = new URL("smtp://test-user:test-key@smtp.go2.unisender.ru:587");
const sender = { address: "noreply@example.org", name: "Radio" };
const letter = {
  to: { address: "person@example.org" },
  subject: "Код входа",
  text: "Код 123456",
  html: '<img src="cid:banner" alt="">Код 123456',
  attachments: [{ cid: "banner", filename: "banner.jpg", contentType: "image/jpeg", content: Buffer.from("image") }],
  messageId: "<mail-job@example.org>",
};

test("UniSender backend is selected per message and the inline banner stays linked", async context => {
  const fetcher = context.mock.method(globalThis, "fetch", async () => Response.json({
    status: "success", job_id: "provider-job", emails: [letter.to.address],
  }));
  const transport = createUniSenderTransport(smtp, "54357", [sender]);
  assert.deepEqual(await transport.sendMail(letter), {
    accepted: [letter.to.address], provider: { jobId: "provider-job", http: 200, code: null },
  });
  assert.equal(fetcher.mock.callCount(), 1);
  const [url, options] = fetcher.mock.calls[0].arguments;
  assert.equal(url, "https://goapi.unisender.ru/ru/transactional/api/v1/email/send.json");
  assert.equal(options.headers["X-API-KEY"], "test-key");
  assert.equal(options.redirect, "error");
  const { message } = JSON.parse(options.body);
  assert.deepEqual(message.options, { custom_backend_id: 54357 });
  assert.equal(message.track_links, 0);
  assert.equal(message.track_read, 0);
  assert.equal(message.from_email, sender.address);
  assert.equal(message.from_name, sender.name);
  assert.deepEqual(message.body, { plaintext: letter.text, html: letter.html });
  assert.deepEqual(message.inline_attachments, [{ name: "banner", type: "image/jpeg", content: "aW1hZ2U=" }]);
  assert.equal(message.global_metadata.mts_message_id, letter.messageId);
});

test("A backend rejection fails the mail without a fallback submission", async context => {
  const fetcher = context.mock.method(globalThis, "fetch", async () => Response.json({
    status: "error", code: 213,
  }, { status: 400 }));
  const transport = createUniSenderTransport(smtp, "54357", [sender]);
  await assert.rejects(transport.sendMail(letter), { mailFailure: "rejected",
    provider: { http: 400, code: 213, jobId: null, reason: "request_rejected" } });
  assert.equal(fetcher.mock.callCount(), 1);
});

test("Recipient suppression is preserved without retrying an unavailable recipient", async context => {
  const fetcher = context.mock.method(globalThis, "fetch", async () => Response.json({
    status: "error", code: 204, failed_emails: { [letter.to.address]: "permanent_unavailable" },
  }, { status: 400 }));
  const transport = createUniSenderTransport(smtp, "54357", [sender]);
  await assert.rejects(transport.sendMail(letter), { mailFailure: "rejected",
    provider: { http: 400, code: 204, jobId: null, reason: "permanent_unavailable" } });
  assert.equal(fetcher.mock.callCount(), 1);
});
