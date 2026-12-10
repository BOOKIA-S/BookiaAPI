jest.mock('nodemailer', () => ({ createTransport: jest.fn() }));

const nodemailer = require('nodemailer');
const mailer = require('../../utils/mailer');

const message = { to: 'lector@test.dev', subject: 'Asunto', text: 'Hola', html: '<p>Hola</p>' };

beforeEach(() => {
  jest.clearAllMocks();
  mailer.resetMailer();
});

describe('getTransportName', () => {
  it('prefers Mailjet, then Brevo, then SMTP, then the console', () => {
    const mailjet = { MAILJET_API_KEY: 'k', MAILJET_SECRET_KEY: 's' };
    expect(mailer.getTransportName({ ...mailjet, BREVO_API_KEY: 'k', SMTP_HOST: 'h' })).toBe(
      'mailjet'
    );
    expect(mailer.getTransportName({ MAILJET_API_KEY: 'k', BREVO_API_KEY: 'k' })).toBe('brevo');
    expect(mailer.getTransportName({ BREVO_API_KEY: 'k', SMTP_HOST: 'h' })).toBe('brevo');
    expect(mailer.getTransportName({ SMTP_HOST: 'h' })).toBe('smtp');
    expect(mailer.getTransportName({})).toBe('console');
  });
});

describe('parseAddress', () => {
  it('splits a display name from the address', () => {
    expect(mailer.parseAddress('BOOKIA <contacto.bookia@gmail.com>')).toEqual({
      name: 'BOOKIA',
      email: 'contacto.bookia@gmail.com',
    });
    expect(mailer.parseAddress('"Equipo" <a@b.c>')).toEqual({ name: 'Equipo', email: 'a@b.c' });
    expect(mailer.parseAddress(' a@b.c ')).toEqual({ name: undefined, email: 'a@b.c' });
  });
});

describe('sendMail', () => {
  it('prints the message outside production when nothing is configured', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    await expect(mailer.sendMail(message, { NODE_ENV: 'development' })).resolves.toBe('console');
    expect(log.mock.calls[0][0]).toContain('Hola');
    log.mockRestore();
  });

  it('only warns in production when nothing is configured, never printing the body', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    await mailer.sendMail(message, { NODE_ENV: 'production' });
    expect(warn).toHaveBeenCalled();
    expect(warn.mock.calls[0][0]).not.toContain('Hola');
    expect(log).not.toHaveBeenCalled();
    warn.mockRestore();
    log.mockRestore();
  });

  it('uses SMTP with the default sender and reuses the transport', async () => {
    const send = jest.fn().mockResolvedValue({});
    nodemailer.createTransport.mockReturnValue({ sendMail: send });
    const env = { SMTP_HOST: 'smtp.gmail.com', SMTP_USER: 'u', SMTP_PASS: 'p' };
    await expect(mailer.sendMail(message, env)).resolves.toBe('smtp');
    await mailer.sendMail(message, env);
    expect(nodemailer.createTransport).toHaveBeenCalledTimes(1);
    expect(nodemailer.createTransport.mock.calls[0][0]).toMatchObject({
      host: 'smtp.gmail.com',
      port: 587,
      secure: false,
      auth: { user: 'u', pass: 'p' },
    });
    expect(send).toHaveBeenCalledWith({ from: mailer.DEFAULT_FROM, ...message });
  });

  it('uses TLS on port 465, SMTP_SECURE overrides it, and auth is optional', async () => {
    nodemailer.createTransport.mockReturnValue({ sendMail: jest.fn() });
    await mailer.sendMail(message, { SMTP_HOST: 'h', SMTP_PORT: '465' });
    expect(nodemailer.createTransport.mock.calls[0][0]).toMatchObject({ port: 465, secure: true });
    expect(nodemailer.createTransport.mock.calls[0][0].auth).toBeUndefined();
    mailer.resetMailer();
    await mailer.sendMail(message, { SMTP_HOST: 'h', SMTP_PORT: '2525', SMTP_SECURE: 'true' });
    expect(nodemailer.createTransport.mock.calls[1][0]).toMatchObject({ secure: true });
  });

  describe('Mailjet', () => {
    const realFetch = global.fetch;
    const env = { MAILJET_API_KEY: 'pub', MAILJET_SECRET_KEY: 'priv', BREVO_API_KEY: 'unused' };
    afterEach(() => {
      global.fetch = realFetch;
    });

    it('posts the message to the Mailjet API with Basic auth and the sender', async () => {
      global.fetch = jest.fn().mockResolvedValue({ ok: true });
      await expect(mailer.sendMail(message, env)).resolves.toBe('mailjet');
      const [url, options] = global.fetch.mock.calls[0];
      expect(url).toBe('https://api.mailjet.com/v3.1/send');
      expect(options.headers.authorization).toBe(
        `Basic ${Buffer.from('pub:priv').toString('base64')}`
      );
      expect(JSON.parse(options.body)).toEqual({
        Messages: [
          {
            From: { Email: 'contacto.bookia@gmail.com', Name: 'BOOKIA' },
            To: [{ Email: 'lector@test.dev' }],
            Subject: 'Asunto',
            TextPart: 'Hola',
            HTMLPart: '<p>Hola</p>',
          },
        ],
      });
    });

    it('rejects when Mailjet answers with an error', async () => {
      global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 401 });
      await expect(mailer.sendMail(message, env)).rejects.toThrow('Mailjet answered 401');
    });
  });

  describe('Brevo', () => {
    const realFetch = global.fetch;
    afterEach(() => {
      global.fetch = realFetch;
    });

    it('posts the message to the Brevo API with the configured sender', async () => {
      global.fetch = jest.fn().mockResolvedValue({ ok: true });
      const env = { BREVO_API_KEY: 'key', EMAIL_FROM: 'BOOKIA <hola@bookia.mx>' };
      await expect(mailer.sendMail(message, env)).resolves.toBe('brevo');
      const [url, options] = global.fetch.mock.calls[0];
      expect(url).toBe('https://api.brevo.com/v3/smtp/email');
      expect(options.headers['api-key']).toBe('key');
      expect(JSON.parse(options.body)).toEqual({
        sender: { name: 'BOOKIA', email: 'hola@bookia.mx' },
        to: [{ email: 'lector@test.dev' }],
        subject: 'Asunto',
        textContent: 'Hola',
        htmlContent: '<p>Hola</p>',
      });
    });

    it('rejects when Brevo answers with an error', async () => {
      global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 401 });
      await expect(mailer.sendMail(message, { BREVO_API_KEY: 'bad' })).rejects.toThrow('401');
    });
  });
});
