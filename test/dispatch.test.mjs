// 발송 모듈 통합 테스트: 로컬 HTTPS 푸시 서비스(모의)로 보내고, 수신자 키로 복호화해 payload 무결성을 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import webpush from 'web-push';
import ece from 'http_ece';
import { configureVapid, collectSubscriptions, sendToAll, derivePublicKey } from '../server/alertkit/dispatch.mjs';

test('VAPID 공개키는 비밀키에서 결정적으로 계산된다', () => {
  const k = webpush.generateVAPIDKeys();
  assert.equal(derivePublicKey(k.privateKey), k.publicKey);
});

test('구독 수집: 중복 제거 + 잘못된 형식 무시', () => {
  const s = { endpoint: 'https://x/1', keys: { p256dh: 'a', auth: 'b' } };
  const out = collectSubscriptions(JSON.stringify(s), JSON.stringify([s, { endpoint: 'https://x/2', keys: { p256dh: 'a', auth: 'b' } }, { bad: true }]), 'not json', '');
  assert.equal(out.length, 2);
});

test('모의 푸시 서비스로 발송 → VAPID 헤더 + 복호화 payload 일치, 410은 gone 처리', async (t) => {
  let cert, key;
  try {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-'));
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${dir}/k.pem`, '-out', `${dir}/c.pem`, '-days', '1', '-subj', '/CN=localhost'], { stdio: 'ignore' });
    cert = fs.readFileSync(`${dir}/c.pem`);
    key = fs.readFileSync(`${dir}/k.pem`);
  } catch {
    return t.skip('openssl 없음');
  }
  const recv = crypto.createECDH('prime256v1');
  recv.generateKeys();
  const auth = crypto.randomBytes(16);
  const seen = [];
  const server = https.createServer({ cert, key }, (req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (req.url.startsWith('/gone')) { res.writeHead(410); return res.end('gone'); }
      seen.push({ headers: req.headers, body: Buffer.concat(chunks) });
      res.writeHead(201);
      res.end();
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const prev = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; // 이 테스트 프로세스 안에서만(로컬 모의 서버용)
  try {
    const vapid = webpush.generateVAPIDKeys();
    configureVapid({ subject: 'mailto:test@example.com', privateKey: vapid.privateKey });
    const sub = (p) => ({ endpoint: `https://127.0.0.1:${port}${p}`, keys: { p256dh: recv.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } });
    const payload = { v: 1, type: 'alert', id: 'x', title: '매출 급감', body: '오늘 매출이 평소보다 32% 낮아요.', evidence: ['차이 −32%'] };
    const r = await sendToAll([sub('/ok'), sub('/gone')], payload, { topic: 'sales_drop', urgency: 'high' });
    assert.equal(r.sent, 1);
    assert.equal(r.failed, 1);
    assert.equal(r.gone.length, 1);
    const got = seen[0];
    assert.match(got.headers.authorization, /^vapid t=.+, k=.+/);
    assert.equal(got.headers['content-encoding'], 'aes128gcm');
    assert.equal(got.headers.topic, 'sales_drop');
    const plain = ece.decrypt(got.body, { version: 'aes128gcm', privateKey: recv, authSecret: auth.toString('base64url') });
    assert.deepEqual(JSON.parse(plain.toString('utf8')), payload);
  } finally {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = prev;
    server.close();
  }
});
