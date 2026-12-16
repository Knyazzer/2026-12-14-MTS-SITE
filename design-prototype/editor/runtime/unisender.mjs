function rejection(reason) {
  return Object.assign(new Error("UniSender Go отклонил запрос на отправку"), { mailFailure: reason });
}

export function createUniSenderTransport(smtp, backendId, senders) {
  const backend = Number(backendId);
  const sender = senders.length === 1 ? senders[0] : null;
  if (!/^[1-9]\d*$/.test(backendId) || !Number.isSafeInteger(backend)
      || smtp.hostname !== "smtp.go2.unisender.ru" || !smtp.password || !sender?.address) {
    throw Error("Проверьте SMTP-реквизиты и backend UniSender Go");
  }
  const apiKey = decodeURIComponent(smtp.password);

  return {
    async sendMail({ to, subject, text, html, attachments, messageId, signal }) {
      const inline = [];
      const files = [];
      for (const { cid, filename, contentType, content } of attachments) {
        (cid ? inline : files).push({
          name: cid || filename,
          type: contentType || "application/octet-stream",
          content: content.toString("base64"),
        });
      }
      const message = {
        recipients: [{ email: to.address }],
        from_email: sender.address,
        from_name: sender.name || undefined,
        subject,
        body: { plaintext: text, html },
        track_links: 0,
        track_read: 0,
        headers: { "X-UNISENDER-GO-Template-Engine": "none" },
        global_metadata: { mts_message_id: messageId },
        inline_attachments: inline.length ? inline : undefined,
        attachments: files.length ? files : undefined,
        options: { custom_backend_id: backend },
      };
      const response = await fetch("https://goapi.unisender.ru/ru/transactional/api/v1/email/send.json", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-API-KEY": apiKey },
        body: JSON.stringify({ message }),
        redirect: "error",
        signal,
      });
      if (response.status === 429) throw rejection("transient");
      if (response.status >= 400 && response.status < 500 && response.status !== 408) throw rejection("rejected");
      if (!response.ok) throw Error("Не удалось подтвердить приём письма через UniSender Go");
      const receipt = await response.json();
      if (receipt.status !== "success" || !receipt.job_id) throw Error("UniSender Go не вернул квитанцию");
      if (Object.hasOwn(receipt.failed_emails ?? {}, to.address)
          || (Array.isArray(receipt.emails) && !receipt.emails.includes(to.address))) throw rejection("rejected");
      return { accepted: [to.address] };
    },
  };
}
