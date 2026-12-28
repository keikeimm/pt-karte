// Slack の投稿を受けて Claude Code のタスク(API トリガー)を起動する中継 Worker。
// Cloudflare のダッシュボードにこのファイル1つを貼り付けて公開できる。
//
// 環境変数:
//   SLACK_SIGNING_SECRET (Secret) / ROUTINE_TOKEN (Secret)
//   ROUTINE_FIRE_URL / SLACK_CHANNEL_ID / ALLOWED_USER_IDS (カンマ区切り)

const MAX_SKEW_SECONDS = 300;

export async function verifySlackSignature(secret, timestamp, body, signature, now = Date.now()) {
  if (!secret || !timestamp || !signature) return false;
  if (!(Math.abs(now / 1000 - Number(timestamp)) <= MAX_SKEW_SECONDS)) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, enc.encode(`v0:${timestamp}:${body}`));
  const expected = 'v0=' + [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}

// 起動してよい投稿だけを通す。自分の返信(🤖始まり・アプリ経由)は無限ループ防止のため除外。
export function isRequest(event, env) {
  if (!event || event.type !== 'message') return false;
  if (event.subtype && !['file_share', 'thread_broadcast'].includes(event.subtype)) return false;
  if (event.bot_id || event.app_id) return false;
  if (event.channel !== env.SLACK_CHANNEL_ID) return false;
  const allowed = String(env.ALLOWED_USER_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!allowed.includes(event.user)) return false;
  const text = String(event.text || '').trim();
  return text !== '' && !text.startsWith('🤖') && !text.startsWith(':robot_face:');
}

async function fireRoutine(event, env) {
  const request = {
    channel: event.channel,
    user: event.user,
    ts: event.ts,
    thread_ts: event.thread_ts || event.ts,
    text: event.text,
  };
  const res = await fetch(env.ROUTINE_FIRE_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.ROUTINE_TOKEN}`,
      'anthropic-beta': 'experimental-cc-routine-2026-04-01',
      'anthropic-version': '2023-06-01',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ text: JSON.stringify(request) }),
  });
  if (!res.ok) console.error('routine fire failed', res.status, await res.text());
}

export default {
  async fetch(req, env, ctx) {
    if (req.method !== 'POST') return new Response('ok');
    const body = await req.text();
    const valid = await verifySlackSignature(
      env.SLACK_SIGNING_SECRET,
      req.headers.get('x-slack-request-timestamp'),
      body,
      req.headers.get('x-slack-signature'),
    );
    if (!valid) return new Response('invalid signature', { status: 401 });

    const payload = JSON.parse(body);
    if (payload.type === 'url_verification') return new Response(payload.challenge);
    // 応答が遅れた場合の再送は、二重起動を避けるため無視する
    if (req.headers.get('x-slack-retry-reason') === 'http_timeout') return new Response('ok');
    // Slack は3秒以内の応答が必要なので、起動は裏で行う
    if (isRequest(payload.event, env)) ctx.waitUntil(fireRoutine(payload.event, env));
    return new Response('ok');
  },
};
