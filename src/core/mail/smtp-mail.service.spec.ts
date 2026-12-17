import { createTransport } from 'nodemailer';

import { ConfigService } from '@/core/config/config.service';
import { Config } from '@/core/config/config.types';

import { SmtpMailService } from './smtp-mail.service';

jest.mock('nodemailer', () => ({ createTransport: jest.fn() }));

const sendMail = jest.fn();

/** Typed like the validated env: numbers and booleans are already converted by Joi. */
const configValues: Partial<Config> = {
  SMTP_HOST: 'localhost',
  SMTP_PORT: 1025,
  SMTP_SECURE: false,
  SMTP_USER: '',
  SMTP_PASSWORD: '',
  SMTP_FROM: 'no-reply@file-converter.local',
};

const createService = (overrides: Partial<Config> = {}): SmtpMailService => {
  const values = { ...configValues, ...overrides };
  const config = { get: (key: keyof Config) => values[key] } as ConfigService;
  return new SmtpMailService(config);
};

const message = { to: 'user@example.com', subject: 'Confirm your email', text: 'Code: 123456' };

describe('SmtpMailService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(createTransport).mockReturnValue({ sendMail } as never);
  });

  it('creates the SMTP transport from config, without auth when SMTP_USER is empty', () => {
    createService();

    expect(createTransport).toHaveBeenCalledWith({
      host: 'localhost',
      port: 1025,
      secure: false,
      auth: undefined,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 10_000,
    });
  });

  it('passes credentials and secure=true when they are configured', () => {
    createService({ SMTP_SECURE: true, SMTP_USER: 'mailer', SMTP_PASSWORD: 'pw' });

    expect(createTransport).toHaveBeenCalledWith(
      expect.objectContaining({ secure: true, auth: { user: 'mailer', pass: 'pw' } }),
    );
  });

  it('sends the message with SMTP_FROM as the sender', async () => {
    sendMail.mockResolvedValue({});

    await createService().send(message);

    expect(sendMail).toHaveBeenCalledWith({ from: 'no-reply@file-converter.local', ...message });
  });

  it('rethrows a delivery error so the caller can answer 503', async () => {
    sendMail.mockRejectedValue(new Error('connect ECONNREFUSED'));

    await expect(createService().send(message)).rejects.toThrow('ECONNREFUSED');
  });
});
