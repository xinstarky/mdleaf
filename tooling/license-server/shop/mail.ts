import { randomBytes } from 'node:crypto';
import { connect as netConnect, type Socket } from 'node:net';
import { hostname } from 'node:os';
import { connect as tlsConnect } from 'node:tls';

interface ShopMailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface SmtpConfig {
  host: string;
  port: number;
  /** true 使用隐式 TLS（常见端口 465）；false 时优先 STARTTLS。 */
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  fromName: string;
  /** 允许在服务器不支持 STARTTLS 时继续明文发送（仅限可信内网/本地中继）。 */
  allowInsecure: boolean;
  /** 连接与响应超时（毫秒，默认 15000）。 */
  timeoutMs?: number;
}

export type SendMail = (message: ShopMailMessage) => Promise<void>;

interface SmtpResponse {
  code: number;
  lines: string[];
}

const DEFAULT_TIMEOUT_MS = 15_000;
const EMAIL_ADDRESS_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/u;

function assertHeaderSafe(value: string, name: string): string {
  const trimmed = value.trim();
  if (trimmed === '' || /[\r\n]/u.test(trimmed)) {
    throw new Error(`SMTP ${name} 无效`);
  }
  return trimmed;
}

function sanitizeAddress(value: string, name: string): string {
  const trimmed = assertHeaderSafe(value, name);
  if (!EMAIL_ADDRESS_RE.test(trimmed) || /[<>]/u.test(trimmed)) {
    throw new Error(`SMTP ${name} 无效`);
  }
  return trimmed;
}

function encodeHeaderText(value: string): string {
  return /^[\x20-\x7e]*$/u.test(value)
    ? value
    : `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`;
}

function wrapBase64(input: Buffer): string {
  const encoded = input.toString('base64');
  const lines: string[] = [];
  for (let index = 0; index < encoded.length; index += 76) {
    lines.push(encoded.slice(index, index + 76));
  }
  return lines.join('\r\n');
}

function buildMessage(config: SmtpConfig, message: ShopMailMessage): string {
  const from = sanitizeAddress(config.from, 'from');
  const fromName = assertHeaderSafe(config.fromName, 'fromName');
  const to = sanitizeAddress(message.to, 'to');
  const subject = assertHeaderSafe(message.subject, 'subject');
  const messageId = `<${randomBytes(12).toString('hex')}@${from.split('@')[1] ?? 'localhost'}>`;
  const headers = [
    `From: ${encodeHeaderText(fromName)} <${from}>`,
    `To: <${to}>`,
    `Subject: ${encodeHeaderText(subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: ${messageId}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
  ];
  // base64 编码的正文不含以 "." 开头的行，无需 dot-stuffing
  return `${headers.join('\r\n')}\r\n\r\n${wrapBase64(Buffer.from(message.text, 'utf8'))}\r\n.\r\n`;
}

class SmtpConnection {
  private socket: Socket;
  private buffer = '';
  private pending: Array<{
    resolve: (response: SmtpResponse) => void;
    reject: (error: Error) => void;
  }> = [];
  private responseLines: string[] = [];
  private closed = false;
  private readonly timeoutMs: number;

  constructor(socket: Socket, timeoutMs: number) {
    this.socket = socket;
    this.timeoutMs = timeoutMs;
    this.attach(socket);
  }

  private attach(socket: Socket): void {
    this.socket = socket;
    this.buffer = '';
    this.responseLines = [];
    socket.setTimeout(this.timeoutMs);
    socket.on('timeout', () => {
      this.fail(new Error('SMTP 连接超时'));
    });
    socket.on('error', (error) => {
      this.fail(error instanceof Error ? error : new Error(String(error)));
    });
    socket.on('close', () => {
      if (!this.closed) this.fail(new Error('SMTP 连接已关闭'));
    });
    socket.on('data', (chunk: Buffer) => {
      this.buffer += chunk.toString('utf8');
      this.drain();
    });
  }

  private drain(): void {
    for (;;) {
      const index = this.buffer.indexOf('\n');
      if (index < 0) return;
      const line = this.buffer.slice(0, index).replace(/\r$/u, '');
      this.buffer = this.buffer.slice(index + 1);
      this.responseLines.push(line);
      if (/^\d{3} /u.test(line)) {
        const code = Number.parseInt(line.slice(0, 3), 10);
        const response = { code, lines: this.responseLines };
        this.responseLines = [];
        const waiter = this.pending.shift();
        if (waiter) waiter.resolve(response);
      } else if (/^\d{3}$/u.test(line)) {
        // 有些服务器在 220 等单行响应中省略空格，继续等待下一条或直接作为最终行处理
        const code = Number.parseInt(line.slice(0, 3), 10);
        const response = { code, lines: [...this.responseLines] };
        this.responseLines = [];
        const waiter = this.pending.shift();
        if (waiter) waiter.resolve(response);
      }
    }
  }

  private fail(error: Error): void {
    if (this.closed) return;
    this.closed = true;
    this.socket.destroy();
    const waiters = this.pending.splice(0);
    for (const waiter of waiters) waiter.reject(error);
  }

  readResponse(): Promise<SmtpResponse> {
    return new Promise((resolve, reject) => {
      if (this.closed) {
        reject(new Error('SMTP 连接已关闭'));
        return;
      }
      this.pending.push({ resolve, reject });
      this.drain();
    });
  }

  async command(command: string, expected: readonly number[]): Promise<SmtpResponse> {
    this.socket.write(`${command}\r\n`);
    const response = await this.readResponse();
    if (!expected.includes(response.code)) {
      throw new Error(`SMTP 命令失败（${response.code}）：${response.lines.join(' ')}`);
    }
    return response;
  }

  async writeRaw(payload: string, expected: readonly number[]): Promise<SmtpResponse> {
    this.socket.write(payload);
    const response = await this.readResponse();
    if (!expected.includes(response.code)) {
      throw new Error(`SMTP 数据提交失败（${response.code}）：${response.lines.join(' ')}`);
    }
    return response;
  }

  upgradeToTls(host: string, rejectUnauthorized: boolean): Promise<void> {
    return new Promise((resolve, reject) => {
      this.closed = true;
      const raw = this.socket;
      raw.removeAllListeners('data');
      raw.removeAllListeners('error');
      raw.removeAllListeners('timeout');
      raw.removeAllListeners('close');
      const secured = tlsConnect(
        {
          socket: raw,
          servername: host,
          rejectUnauthorized,
        },
        () => {
          this.closed = false;
          this.attach(secured);
          resolve();
        },
      );
      secured.once('error', (error) => {
        reject(error instanceof Error ? error : new Error(String(error)));
      });
    });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    try {
      this.socket.write('QUIT\r\n');
    } catch {
      /* 忽略退出命令写入失败 */
    }
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.socket.destroy();
        resolve();
      }, 500);
      this.socket.once('close', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    this.closed = true;
  }

  destroy(): void {
    this.closed = true;
    this.socket.destroy();
  }
}

function connectSocket(config: SmtpConfig, timeoutMs: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = config.secure
      ? tlsConnect({
          host: config.host,
          port: config.port,
          servername: config.host,
          rejectUnauthorized: true,
        })
      : netConnect({ host: config.host, port: config.port });
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error('SMTP 连接超时'));
    }, timeoutMs);
    const onError = (error: Error): void => {
      clearTimeout(timer);
      socket.destroy();
      reject(error);
    };
    socket.once('error', onError);
    socket.once(config.secure ? 'secureConnect' : 'connect', () => {
      clearTimeout(timer);
      socket.off('error', onError);
      resolve(socket);
    });
  });
}

function supportsStartTls(response: SmtpResponse): boolean {
  return response.lines.some((line) => /^\d{3}[ -]STARTTLS\b/iu.test(line));
}

function authMechanisms(response: SmtpResponse): Set<string> {
  const set = new Set<string>();
  for (const line of response.lines) {
    const match = /^\d{3}[ -]AUTH[ =](.+)$/iu.exec(line);
    if (match === null) continue;
    for (const item of (match[1] ?? '').split(/\s+/u)) {
      if (item !== '') set.add(item.toUpperCase());
    }
  }
  return set;
}

/** 创建 SMTP 邮件发送器：零第三方依赖，支持隐式 TLS 与 STARTTLS，优先 AUTH PLAIN / LOGIN。 */
export function createSmtpMailer(config: SmtpConfig): SendMail {
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const hostName = hostname() || 'localhost';
  return async (message: ShopMailMessage): Promise<void> => {
    const from = sanitizeAddress(config.from, 'from');
    const to = sanitizeAddress(message.to, 'to');
    const payload = buildMessage(config, message);
    const socket = await connectSocket(config, timeoutMs);
    const connection = new SmtpConnection(socket, timeoutMs);
    try {
      const greeting = await connection.readResponse();
      if (greeting.code !== 220) {
        throw new Error(`SMTP 服务未就绪（${greeting.code}）`);
      }
      let ehlo = await connection.command(`EHLO ${hostName}`, [250]);
      if (!config.secure) {
        if (supportsStartTls(ehlo)) {
          await connection.command('STARTTLS', [220]);
          await connection.upgradeToTls(config.host, true);
          ehlo = await connection.command(`EHLO ${hostName}`, [250]);
        } else if (!config.allowInsecure) {
          throw new Error('SMTP 服务器不支持 STARTTLS，已拒绝明文发送');
        }
      }
      if (config.user !== '') {
        const mechanisms = authMechanisms(ehlo);
        if (mechanisms.has('PLAIN') || mechanisms.size === 0) {
          const token = Buffer.from(`\0${config.user}\0${config.pass}`, 'utf8').toString('base64');
          await connection.command(`AUTH PLAIN ${token}`, [235]);
        } else if (mechanisms.has('LOGIN')) {
          await connection.command('AUTH LOGIN', [334]);
          await connection.command(Buffer.from(config.user, 'utf8').toString('base64'), [334]);
          await connection.command(Buffer.from(config.pass, 'utf8').toString('base64'), [235]);
        } else {
          throw new Error('SMTP 服务器不支持 AUTH PLAIN / LOGIN');
        }
      }
      await connection.command(`MAIL FROM:<${from}>`, [250]);
      await connection.command(`RCPT TO:<${to}>`, [250, 251]);
      await connection.command('DATA', [354]);
      await connection.writeRaw(payload, [250]);
      await connection.close();
    } catch (error) {
      connection.destroy();
      throw error;
    }
  };
}
