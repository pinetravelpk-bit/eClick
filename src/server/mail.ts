import { createTransport, type Transporter } from 'nodemailer';
import { config } from './config';

export type MailMessage = { to: string; subject: string; text: string };

/**
 * smtp: delivered through the configured SMTP server.
 * log:  development only — the message is printed in the server log and nothing leaves the machine.
 * none: production without SMTP — nothing is sent and the message body is not logged, because it
 *       may contain a sign-in or reset link.
 */
export type MailTransport = 'smtp' | 'log' | 'none';

export function mailTransport(): MailTransport {
  if (config.smtpUrl && config.mailFrom) return 'smtp';
  return config.isProduction ? 'none' : 'log';
}

let cached: { url: string; transporter: Transporter } | null = null;

function smtp() {
  if (!cached || cached.url !== config.smtpUrl) {
    const url = new URL(config.smtpUrl);
    cached = {
      url: config.smtpUrl,
      transporter: createTransport({
        host: url.hostname,
        port: Number(url.port) || (url.protocol === 'smtps:' ? 465 : 587),
        // smtps:// encrypts from the first byte; smtp:// upgrades with STARTTLS when the server offers it.
        secure: url.protocol === 'smtps:',
        auth: url.username ? { user: decodeURIComponent(url.username), pass: decodeURIComponent(url.password) } : undefined,
        connectionTimeout: 10_000,
        socketTimeout: 15_000,
      }),
    };
  }
  return cached.transporter;
}

/** Messages "sent" in log mode, newest last. Lets a developer (and the tests) follow a link without a mail server. */
const outbox: MailMessage[] = [];
export const devOutbox = (): readonly MailMessage[] => outbox;

/**
 * Sends one plain-text message. Returns whether it was handed to a mail server — callers must not tell
 * the user "email sent" unless `delivered` is true.
 */
export async function sendMail(input: MailMessage): Promise<{ delivered: boolean; transport: MailTransport }> {
  // Subjects carry names typed by users; a line break there must never become an extra mail header.
  const message = { ...input, subject: input.subject.replace(/[\r\n\t]+/g, ' ').slice(0, 200) };
  const transport = mailTransport();
  if (transport === 'smtp') {
    await smtp().sendMail({ from: config.mailFrom, to: message.to, subject: message.subject, text: message.text });
    return { delivered: true, transport };
  }
  if (transport === 'log') {
    outbox.push(message);
    if (outbox.length > 50) outbox.shift();
    console.info(`[mail:log] Email is not configured, so this message was NOT sent.\n  To: ${message.to}\n  Subject: ${message.subject}\n${message.text.replace(/^/gm, '  ')}`);
    return { delivered: false, transport };
  }
  console.warn(`[mail] Email is not configured (set SMTP_URL and MAIL_FROM). A message with subject "${message.subject}" was not sent.`);
  return { delivered: false, transport };
}
