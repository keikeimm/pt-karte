import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { APP_VERSION, APP_UPDATED_AT } from '../js/version.js';

const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');

test('アプリ更新の表示は sw.js の版と一緒に更新されている', () => {
  assert.equal(APP_VERSION, sw.match(/CACHE_VERSION = '([^']+)'/)[1]);
  assert.match(APP_UPDATED_AT, /^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/);
  assert.match(sw, /'\.\/js\/version\.js'/);
});
