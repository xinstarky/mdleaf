import { createServer, type Server, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createSmtpMailer } from '../shop/mail.ts';

interface CapturedSmtp {
  port: number;
  commands: string[];
  data: string[];
  close(): Promise<void>;
}

async function startFakeSmtp(): Promise<CapturedSmtp> {
  const commands: string[] = [];
  const data: string[] = [];
  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.setEncoding('utf8');
    socket.write('220 fake-smtp ESMTP\r\n');
    let buffer = '';
    let inData = false;
    let dataBuffer = '';
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      for (;;) {
        const index = buffer.indexOf('\r\n');
        if (index < 0) return;
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        if (inData) {
          if (line === '.') {
            inData = false;
            data.push(dataBuffer);
            dataBuffer = '';
            socket.write('250 queued\r\n');
          } else {
            dataBuffer += `${line}\r\n`;
          }
          continue;
        }
        commands.push(line);
        const upper = line.toUpperCase();
        if (upper.startsWith('EHLO')) socket.write('250-fake-smtp\r\n250 AUTH PLAIN LOGIN\r\n');
        else if (upper.startsWith('AUTH PLAIN')) socket.write('235 authenticated\r\n');
        else if (upper.startsWith('MAIL FROM') || upper.startsWith('RCPT TO')) {
          socket.write('250 ok\r\n');
        } else if (upper === 'DATA') {
          inData = true;
          socket.write('354 end with .\r\n');
        } else if (upper === 'QUIT') {
          socket.write('221 bye\r\n');
          socket.end();
        } else {
          socket.write('500 unknown\r\n');
        }
      }
    });
    socket.on('error', () => undefined);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('missing port');
  return {
    port: address.port,
    commands,
    data,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

let fake: CapturedSmtp | null = null;
afterEach(async () => {
  if (fake !== null) {
    await fake.close();
    fake = null;
  }
});

describe('createSmtpMailer', () => {
  it('通过明文本地 SMTP 完成 EHLO/AUTH PLAIN/MAIL/RCPT/DATA 并编码中文主题与正文', async () => {
    fake = await startFakeSmtp();
    const mailer = createSmtpMailer({
      host: '127.0.0.1',
      port: fake.port,
      secure: false,
      user: 'sender@example.com',
      pass: 'secret-pass',
      from: 'noreply@example.com',
      fromName: 'Mdleaf 商店',
      allowInsecure: true,
      timeoutMs: 3000,
    });
    await mailer({ to: 'buyer@example.com', subject: 'Mdleaf 商店验证码', text: '验证码：123456' });
    expect(fake.commands.some((line) => line.startsWith('EHLO '))).toBe(true);
    expect(fake.commands.some((line) => line.startsWith('AUTH PLAIN '))).toBe(true);
    expect(fake.commands).toContain('MAIL FROM:<noreply@example.com>');
    expect(fake.commands).toContain('RCPT TO:<buyer@example.com>');
    const raw = fake.data[0] ?? '';
    expect(raw).toContain('From: =?UTF-8?B?');
    expect(raw).toContain('To: <buyer@example.com>');
    expect(raw).toContain('Subject: =?UTF-8?B?');
    expect(raw).toContain('Content-Transfer-Encoding: base64');
    const body = raw.split('\r\n\r\n')[1] ?? '';
    expect(Buffer.from(body.replace(/\r\n/gu, ''), 'base64').toString('utf8')).toBe(
      '验证码：123456',
    );
  });

  it('服务器不支持 STARTTLS 且未显式允许明文时拒绝发送，并拒绝非法地址', async () => {
    fake = await startFakeSmtp();
    const mailer = createSmtpMailer({
      host: '127.0.0.1',
      port: fake.port,
      secure: false,
      user: '',
      pass: '',
      from: 'noreply@example.com',
      fromName: 'Mdleaf',
      allowInsecure: false,
      timeoutMs: 3000,
    });
    await expect(mailer({ to: 'buyer@example.com', subject: 'hi', text: 'hello' })).rejects.toThrow(
      /STARTTLS/,
    );
    await expect(
      mailer({ to: 'bad\r\nBcc: evil@example.com', subject: 'hi', text: 'hello' }),
    ).rejects.toThrow(/无效/);
  });
});
