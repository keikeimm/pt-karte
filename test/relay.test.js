import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import worker, { verifySlackSignature, isRequest } from '../relay/worker.js';

const env = {
  SLACK_SIGNING_SECRET: 'test-secret',
  ROUTINE_TOKEN: 'test-token',
  ROUTINE_FIRE_URL: 'https://example.invalid/fire',
  SLACK_CHANNEL_ID: 'C1',
  ALLOWED_USER_IDS: 'U1, U2',
};
const message = { type: 'message', channel: 'C1', user: 'U1', ts: '1.2', text: '見出しを直して' };
const sign = (ts, body) => 'v0=' + createHmac('sha256', env.SLACK_SIGNING_SECRET).update(`v0:${ts}:${body}`).digest('hex');

async function send(payload, { signature, headers = {} } = {}) {
  const body = JSON.stringify(payload);
  const ts = String(Math.floor(Date.now() / 1000));
  const waits = [];
  const res = await worker.fetch(
    new Request('https://relay.invalid/', {
      method: 'POST',
      body,
      headers: { 'x-slack-request-timestamp': ts, 'x-slack-signature': signature ?? sign(ts, body), ...headers },
    }),
    env,
    { waitUntil: (p) => waits.push(p) },
  );
  await Promise.all(waits);
  return res;
}

test('署名が正しく新しいものだけを受け付ける', async () => {
  const now = 1_000_000_000_000;
  const ts = String(now / 1000);
  assert.equal(await verifySlackSignature('test-secret', ts, 'x', sign(ts, 'x'), now), true);
  assert.equal(await verifySlackSignature('test-secret', ts, 'y', sign(ts, 'x'), now), false);
  assert.equal(await verifySlackSignature('test-secret', ts, 'x', sign(ts, 'x'), now + 600_000), false);
});

test('対象外の投稿では起動しない', () => {
  assert.equal(isRequest(message, env), true);
  for (const patch of [
    { user: 'U9' }, { channel: 'C9' }, { bot_id: 'B1' }, { app_id: 'A1' },
    { subtype: 'message_changed' }, { text: '🤖 直しました' }, { text: ':robot_face: 直しました' }, { text: ' ' },
  ]) {
    assert.equal(isRequest({ ...message, ...patch }, env), false, JSON.stringify(patch));
  }
});

test('署名つきの依頼でタスクを1回だけ起動する', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, init });
    return new Response('{}');
  });
  assert.equal((await send({ type: 'event_callback', event: message })).status, 200);
  assert.equal((await send({ event: message }, { signature: 'v0=bad' })).status, 401);
  await send({ event: message }, { headers: { 'x-slack-retry-reason': 'http_timeout' } });
  assert.equal(await (await send({ type: 'url_verification', challenge: 'abc' })).text(), 'abc');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.headers.Authorization, 'Bearer test-token');
  assert.equal(JSON.parse(JSON.parse(calls[0].init.body).text).thread_ts, '1.2');
});
