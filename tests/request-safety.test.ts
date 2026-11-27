import {IncomingMessage, ServerResponse} from 'node:http';
import {Socket} from 'node:net';
import {expect, it, vi} from 'vitest';
import {handler} from '../server/http';
import {consumeCreation, ipTicket, makeCreation} from '../server/security';

const secret = 'fixture-signing-secret';
const ip = '192.0.2.11';

it('作成の札は回線が替わっても期限内なら1回だけ使える', () => {
  const token = makeCreation(1, secret, ip);
  expect(consumeCreation(token, secret, '192.0.2.12')).toBe(1);
  expect(() => consumeCreation(token, secret, ip)).toThrow();
});

it('作成の札は発行から30分間有効にする', () => {
  vi.useFakeTimers({toFake: ['Date']});
  try {
    vi.setSystemTime(1_200_000);
    const valid = makeCreation(1, secret, ip);
    const expired = makeCreation(1, secret, ip);
    vi.setSystemTime(2_999_999);
    expect(consumeCreation(valid, secret, ip)).toBe(1);
    vi.setSystemTime(3_000_000);
    expect(() => consumeCreation(expired, secret, ip)).toThrow();
  } finally {
    vi.useRealTimers();
  }
});

it('Vercelでは上書きされた接続元を先に回数制限に使う', async () => {
  vi.stubEnv('VERCEL', '1');
  vi.stubEnv('AI_PROVIDER', 'mock');
  vi.stubEnv('RATE_LIMIT_SECRET', secret);
  vi.stubEnv('IP_RATE_MAX', '10');
  vi.useFakeTimers({toFake: ['Date']});
  vi.setSystemTime(2_400_000);
  try {
    for (let i = 0; i < 10; i++) expect(ipTicket(ip, secret, 10)).toBe(true);
    const req = Object.assign(new IncomingMessage(new Socket()), {
      method: 'POST',
      headers: {'content-type': 'application/json', 'x-forwarded-for': ip, 'x-vercel-forwarded-for': '192.0.2.12'},
      body: {action: 'extract', text: '母 80歳 同居。'}
    });
    const res = new ServerResponse(req);
    vi.spyOn(res, 'end').mockReturnValue(res);
    await handler(req, res);
    expect(res.statusCode).toBe(429);
  } finally {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  }
});
