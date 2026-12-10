// Outgoing email (Facade). The transport is picked from the environment, first match wins:
//   1. MAILJET_API_KEY + MAILJET_SECRET_KEY -> Mailjet HTTP API (port 443)
//   2. BREVO_API_KEY -> Brevo HTTP API (port 443)
//      Both HTTP APIs work on hosts that block SMTP ports, like Render free.
//   3. SMTP_HOST     -> any SMTP server through nodemailer (Gmail, Brevo SMTP, Hostinger...)
//   4. nothing       -> no email is sent. Outside production the message is printed to the
//                       console, so a developer can open the link; in production only a warning.
// A failed send never reaches the client: callers log it and answer as usual.
const DEFAULT_FROM = 'BOOKIA <contacto.bookia@gmail.com>';
const MAILJET_URL = 'https://api.mailjet.com/v3.1/send';
const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';
const SMTP_SECURE_PORT = 465;
const SEND_TIMEOUT_MS = 10000;

let smtpTransport;

/** Splits `Name <address>` (or a bare address) into `{ name, email }`. */
function parseAddress(value) {
  const match = /^\s*(.*?)\s*<\s*([^<>\s]+)\s*>\s*$/.exec(value);
  if (match) return { name: match[1].replace(/^"|"$/g, '') || undefined, email: match[2] };
  return { name: undefined, email: value.trim() };
}

/** Which transport the current environment selects: 'mailjet', 'brevo', 'smtp' or 'console'. */
function getTransportName(env = process.env) {
  if (env.MAILJET_API_KEY && env.MAILJET_SECRET_KEY) return 'mailjet';
  if (env.BREVO_API_KEY) return 'brevo';
  if (env.SMTP_HOST) return 'smtp';
  return 'console';
}

function fromAddress(env = process.env) {
  return env.EMAIL_FROM || DEFAULT_FROM;
}

async function sendWithMailjet(message, env) {
  const sender = parseAddress(fromAddress(env));
  const credentials = Buffer.from(`${env.MAILJET_API_KEY}:${env.MAILJET_SECRET_KEY}`);
  const response = await fetch(MAILJET_URL, {
    method: 'POST',
    headers: {
      authorization: `Basic ${credentials.toString('base64')}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      Messages: [
        {
          From: { Email: sender.email, Name: sender.name },
          To: [{ Email: message.to }],
          Subject: message.subject,
          TextPart: message.text,
          HTMLPart: message.html,
        },
      ],
    }),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Mailjet answered ${response.status}`);
  }
}

async function sendWithBrevo(message, env) {
  const response = await fetch(BREVO_URL, {
    method: 'POST',
    headers: { 'api-key': env.BREVO_API_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({
      sender: parseAddress(fromAddress(env)),
      to: [{ email: message.to }],
      subject: message.subject,
      textContent: message.text,
      htmlContent: message.html,
    }),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Brevo answered ${response.status}`);
  }
}

/** Lazily creates the nodemailer transport once (Singleton). */
function getSmtpTransport(env) {
  if (smtpTransport) return smtpTransport;
  const nodemailer = require('nodemailer');
  const port = Number(env.SMTP_PORT) || 587;
  smtpTransport = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port,
    secure: env.SMTP_SECURE ? env.SMTP_SECURE === 'true' : port === SMTP_SECURE_PORT,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    connectionTimeout: SEND_TIMEOUT_MS,
    greetingTimeout: SEND_TIMEOUT_MS,
  });
  return smtpTransport;
}

/**
 * Sends one email. Resolves to the transport used; rejects when the provider fails.
 * @param {{ to: string, subject: string, text: string, html: string }} message
 */
async function sendMail(message, env = process.env) {
  const transport = getTransportName(env);
  if (transport === 'mailjet') {
    await sendWithMailjet(message, env);
  } else if (transport === 'brevo') {
    await sendWithBrevo(message, env);
  } else if (transport === 'smtp') {
    await getSmtpTransport(env).sendMail({ from: fromAddress(env), ...message });
  } else if (env.NODE_ENV === 'production') {
    console.warn(
      `Email is not configured (MAILJET_*, BREVO_API_KEY or SMTP_HOST); "${message.subject}" not sent`
    );
  } else {
    console.log(
      `[email not configured] To: ${message.to}\nSubject: ${message.subject}\n\n${message.text}`
    );
  }
  return transport;
}

/** Test-only: forgets the cached SMTP transport. */
function resetMailer() {
  smtpTransport = undefined;
}

module.exports = { sendMail, getTransportName, parseAddress, resetMailer, DEFAULT_FROM };
