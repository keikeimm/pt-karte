// app.js は export を持たない副作用モジュール（hashchangeで自走するSPA）なので、
// 実際のブラウザ利用に近い形で jsdom 上にDOMを用意し、hash遷移とクリック/入力
// イベントを発火させて検証する結合テスト。
import 'fake-indexeddb/auto';
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, installXlsx, fireClick, fireInput, fireChange, byText, clickByText, flush, navForce, appRoot } from './setup/dom-env.js';

const dom = installDom();
installXlsx(dom); // 「このクライアントを書き出す（Excel）」ボタンが参照するグローバル XLSX
document.body.innerHTML = '<header><span id="netBadge"></span></header><main id="app"></main>';

const { db } = await import('../js/data/adapter.js');
const { newClient, saveClient, createChart, getClient, getChart, listCharts } = await import('../js/store.js');
await import('../js/app.js'); // 副作用: hashchangeを購読し、初回renderを実行

const nav = navForce;
const appEl = appRoot;
function cleanupOverlays() {
  document.querySelectorAll('.overlay, .toast').forEach((n) => n.remove());
}

beforeEach(async () => {
  await db.clear('clients');
  await db.clear('charts');
  cleanupOverlays();
  await nav('#/');
});

describe('クライアント一覧', () => {
  test('クライアントが居ない場合は空状態メッセージ', async () => {
    await nav('#/');
    assert.match(appEl().textContent, /まだお客様がいません/);
  });

  test('登録したクライアントがカードとして一覧に出る（更新順）', async () => {
    const a = newClient({ name: 'Aさん', kana: 'エー', goal: '減量' });
    await saveClient(a);
    await new Promise((r) => setTimeout(r, 5));
    const b = newClient({ name: 'Bさん', kana: 'ビー', goal: '増量' });
    await saveClient(b);

    await nav('#/');
    const cards = appEl().querySelectorAll('.file-card');
    assert.equal(cards.length, 2);
    assert.match(cards[0].textContent, /Bさん/);
    assert.match(cards[1].textContent, /Aさん/);
  });

  test('検索で一致しないカードは非表示になる', async () => {
    await saveClient(newClient({ name: '山田太郎', kana: 'ヤマダ' }));
    await saveClient(newClient({ name: '鈴木花子', kana: 'スズキ' }));
    await nav('#/');

    const search = appEl().querySelector('.search');
    fireInput(search, '鈴木');
    const visible = [...appEl().querySelectorAll('.file-card')].filter((c) => c.style.display !== 'none');
    assert.equal(visible.length, 1);
    assert.match(visible[0].textContent, /鈴木花子/);

    fireInput(search, '');
    const allVisible = [...appEl().querySelectorAll('.file-card')].filter((c) => c.style.display !== 'none');
    assert.equal(allVisible.length, 2);
  });
});

describe('クライアント新規作成', () => {
  test('必須項目が空だとトーストが出て作成されない', async () => {
    await nav('#/');
    clickByText(appEl(), 'button', '＋ お客様');
    clickByText(document.body, '.modal-foot button', '作成');
    await flush();

    assert.match(document.body.textContent, /未入力の必須項目があります/);
    assert.equal((await db.getAll('clients')).length, 0);
    cleanupOverlays();
  });

  test('必須項目を埋めて作成すると保存され詳細画面に遷移する', async () => {
    await nav('#/');
    clickByText(appEl(), 'button', '＋ お客様');
    const modal = document.querySelector('.modal');

    fireInput(modal.querySelector('#cf_name'), '田中一郎');
    fireInput(modal.querySelector('#cf_kana'), 'タナカ');
    fireInput(modal.querySelector('#cf_birthday'), '1990-01-01');
    fireChange(modal.querySelector('#cf_sex'), '男');
    fireInput(modal.querySelector('#cf_phone'), '090-1234-5678');
    fireInput(modal.querySelector('#cf_email'), 'a@example.com');
    fireInput(modal.querySelector('#cf_startDate'), '2026-01-01');

    // 電話は数字以外が自動除去される
    assert.equal(modal.querySelector('#cf_phone').value, '09012345678');

    clickByText(document.body, '.modal-foot button', '作成');
    await flush();

    const all = await db.getAll('clients');
    assert.equal(all.length, 1);
    assert.equal(all[0].name, '田中一郎');
    assert.equal(all[0].sex, '男');
    assert.equal(location.hash, '#/client/' + all[0].id);
  });

  test('電話・メールは未入力でも作成できる（必須ではない）', async () => {
    await nav('#/');
    clickByText(appEl(), 'button', '＋ お客様');
    const modal = document.querySelector('.modal');
    fireInput(modal.querySelector('#cf_name'), '任意項目太郎');
    fireInput(modal.querySelector('#cf_kana'), 'タロウ');
    fireInput(modal.querySelector('#cf_birthday'), '1990-01-01');
    fireChange(modal.querySelector('#cf_sex'), '男');
    fireInput(modal.querySelector('#cf_startDate'), '2026-01-01');
    // 電話・メールは空のまま

    clickByText(document.body, '.modal-foot button', '作成');
    await flush();

    const all = await db.getAll('clients');
    assert.equal(all.length, 1);
    assert.equal(all[0].phone, '');
    assert.equal(all[0].email, '');
  });

  test('氏名だけで作成でき、ほかの項目は空のまま保存される', async () => {
    await nav('#/');
    clickByText(appEl(), 'button', '＋ お客様');
    const modal = document.querySelector('.modal');
    fireInput(modal.querySelector('#cf_name'), '氏名のみ太郎');

    clickByText(document.body, '.modal-foot button', '作成');
    await flush();

    const all = await db.getAll('clients');
    assert.equal(all.length, 1);
    for (const key of ['kana', 'birthday', 'sex', 'startDate']) assert.equal(all[0][key], '');
    assert.equal(location.hash, '#/client/' + all[0].id);
  });

  test('作成すると会員IDが自動採番され、一覧・詳細に表示される', async () => {
    await nav('#/');
    clickByText(appEl(), 'button', '＋ お客様');
    let modal = document.querySelector('.modal');
    assert.match(modal.textContent, /会員IDは保存時に自動採番されます/);

    fireInput(modal.querySelector('#cf_name'), '採番太郎');
    fireInput(modal.querySelector('#cf_kana'), 'サイバン');
    fireInput(modal.querySelector('#cf_birthday'), '1990-01-01');
    fireChange(modal.querySelector('#cf_sex'), '男');
    fireInput(modal.querySelector('#cf_startDate'), '2026-01-01');
    clickByText(document.body, '.modal-foot button', '作成');
    await flush();

    const all = await db.getAll('clients');
    assert.equal(all[0].memberId, 'M00001');

    await nav('#/');
    assert.match(appEl().textContent, /M00001/);

    await nav('#/client/' + all[0].id);
    assert.match(appEl().querySelector('.client-card').textContent, /M00001/);
  });

  test('2人目のクライアントは会員IDが連番になる', async () => {
    const c1 = newClient({ name: 'A', kana: 'A', birthday: '1990-01-01', sex: '男', startDate: '2026-01-01' });
    c1.memberId = 'M00001';
    await saveClient(c1);

    await nav('#/');
    clickByText(appEl(), 'button', '＋ お客様');
    const modal = document.querySelector('.modal');
    fireInput(modal.querySelector('#cf_name'), 'B');
    fireInput(modal.querySelector('#cf_kana'), 'B');
    fireInput(modal.querySelector('#cf_birthday'), '1990-01-01');
    fireChange(modal.querySelector('#cf_sex'), '女');
    fireInput(modal.querySelector('#cf_startDate'), '2026-01-01');
    clickByText(document.body, '.modal-foot button', '作成');
    await flush();

    const all = await db.getAll('clients');
    const b = all.find((c) => c.name === 'B');
    assert.equal(b.memberId, 'M00002');
  });
});

describe('クライアント詳細（ファイルを開いた状態）', () => {
  let client;
  beforeEach(async () => {
    client = newClient({
      name: '被験者A', kana: 'ヒケンシャ', goal: '姿勢改善', birthday: '1990-05-05',
      sex: '女', phone: '09011112222', email: 'a@example.com', startDate: '2026-01-01',
    });
    await saveClient(client);
  });

  test('顧客データが上部に表示され、カルテはまだ無い旨が出る', async () => {
    await nav('#/client/' + client.id);
    assert.match(appEl().querySelector('.client-card').textContent, /被験者A/);
    assert.match(appEl().textContent, /カルテはまだありません/);
  });

  test('カウンセリングシートボタンは初回「新規作成」、作成後は「開く」になる', async () => {
    await nav('#/client/' + client.id);
    const btn = [...appEl().querySelectorAll('.btn-tile')].find((b) => b.textContent.includes('カウンセリングシート'));
    assert.match(btn.textContent, /新規作成/);

    fireClick(btn);
    await flush();
    assert.match(location.hash, /\/chart\//);

    const charts = await listCharts(client.id);
    assert.equal(charts.length, 1);
    assert.equal(charts[0].role, 'counseling');

    await nav('#/client/' + client.id);
    const btn2 = [...appEl().querySelectorAll('.btn-tile')].find((b) => b.textContent.includes('カウンセリングシート'));
    assert.match(btn2.textContent, /開く/);
  });

  test('カウンセリング/注意書きチャートはカルテ一覧に重複表示されない', async () => {
    await createChart(client.id, 'counseling');
    await createChart(client.id, 'precautions');
    await createChart(client.id, 'karte', '2026-02-01');
    await nav('#/client/' + client.id);

    const cards = appEl().querySelectorAll('.chart-card');
    assert.equal(cards.length, 1);
    assert.match(cards[0].textContent, /2026\/02\/01/);
  });

  test('「＋ カルテを作成」で記入日を選んで作成し、エディタへ遷移する', async () => {
    await nav('#/client/' + client.id);
    clickByText(appEl(), 'button', '＋ カルテを作成');
    const modal = document.querySelector('.modal');
    fireChange(modal.querySelector('input[type=date]'), '2026-05-10');
    clickByText(document.body, '.modal-foot button', '作成');
    await flush();

    assert.match(location.hash, /\/chart\//);
    const charts = await listCharts(client.id);
    assert.equal(charts.length, 1);
    assert.equal(charts[0].templateId, 'karte');
    assert.equal(charts[0].date, '2026-05-10');
  });

  test('既に作成済みの記入日ではカルテを作成できない', async () => {
    await createChart(client.id, 'karte', '2026-05-10');
    await nav('#/client/' + client.id);
    clickByText(appEl(), 'button', '＋ カルテを作成');
    const modal = document.querySelector('.modal');
    fireChange(modal.querySelector('input[type=date]'), '2026-05-10');
    clickByText(document.body, '.modal-foot button', '作成');
    await flush();

    assert.match(document.body.textContent, /既に作成されています/);
    assert.ok(document.querySelector('.modal'), 'モーダルは閉じずに残っている');
    assert.equal((await listCharts(client.id)).length, 1); // 追加作成されていない
    cleanupOverlays();
  });

  test('カルテ一覧は記入日の新しい順に並ぶ', async () => {
    await createChart(client.id, 'karte', '2026-01-01');
    await createChart(client.id, 'karte', '2026-03-01');
    await createChart(client.id, 'karte', '2026-02-01');
    await nav('#/client/' + client.id);

    const titles = [...appEl().querySelectorAll('.chart-title')].map((n) => n.textContent);
    assert.deepEqual(titles, ['2026/03/01', '2026/02/01', '2026/01/01']);
  });

  test('顧客データを編集すると保存され画面に反映される', async () => {
    await nav('#/client/' + client.id);
    clickByText(appEl(), 'button', '顧客データを編集');
    const modal = document.querySelector('.modal');
    fireInput(modal.querySelector('#cf_goal'), '体脂肪率-5%');
    clickByText(document.body, '.modal-foot button', '保存');
    await flush();

    assert.match(appEl().querySelector('.client-card').textContent, /体脂肪率-5%/);
    assert.equal((await getClient(client.id)).goal, '体脂肪率-5%');
  });

  test('緊急連絡先・かかりつけ医は基本情報の編集フォームに入っており、保存後カードに表示される', async () => {
    await nav('#/client/' + client.id);
    clickByText(appEl(), 'button', '顧客データを編集');
    const modal = document.querySelector('.modal');
    fireInput(modal.querySelector('#cf_emergencyName'), '編集花子');
    fireInput(modal.querySelector('#cf_emergencyRelation'), '配偶者');
    fireInput(modal.querySelector('#cf_emergencyPhone'), '080-9999-8888');
    fireInput(modal.querySelector('#cf_doctor'), '〇〇クリニック');
    clickByText(document.body, '.modal-foot button', '保存');
    await flush();

    const saved = await getClient(client.id);
    assert.equal(saved.emergencyName, '編集花子');
    assert.equal(saved.emergencyPhone, '08099998888'); // 数字以外は自動除去
    assert.equal(saved.doctor, '〇〇クリニック');

    const cardText = appEl().querySelector('.client-card').textContent;
    assert.match(cardText, /編集花子/);
    assert.match(cardText, /〇〇クリニック/);
  });

  test('クライアント削除で一覧に戻り、データが消える', async () => {
    await nav('#/client/' + client.id);
    clickByText(appEl(), 'button', '削除');
    clickByText(document.body, '.modal-foot button', 'OK');
    await flush();

    assert.equal(location.hash, '#/');
    assert.equal(await getClient(client.id), undefined);
  });

  test('存在しないクライアントIDは一覧にリダイレクトされる', async () => {
    await nav('#/client/does-not-exist');
    assert.equal(location.hash, '#/');
  });

  test('「このクライアントを書き出す（Excel）」でxlsxが書き出される', async () => {
    await nav('#/client/' + client.id);
    clickByText(appEl(), 'button', 'このクライアントを書き出す（Excel）');
    await flush();
    assert.match(document.body.textContent, /書き出し: .*\.xlsx/);
  });
});

describe('予約', () => {
  let client;
  beforeEach(async () => {
    client = newClient({ name: '予約太郎', kana: 'ヨヤク' });
    await saveClient(client);
  });

  async function addViaModal(date, time = '') {
    await nav('#/client/' + client.id);
    clickByText(appEl(), 'button', '＋ 予約を追加');
    fireInput(document.querySelector('#rsvDate'), date);
    fireInput(document.querySelector('#rsvTime'), time);
    clickByText(document.body, '.modal-foot button', '登録');
    await flush();
  }

  test('登録した予約はお客様ページと最初の画面に近い順で並ぶ', async () => {
    await addViaModal('2099-02-01', '10:00');
    await addViaModal('2099-01-01');
    assert.equal(appEl().querySelectorAll('#reservations .rsv-card').length, 2);

    await nav('#/');
    const titles = [...appEl().querySelectorAll('#upcoming .chart-title')].map((n) => n.textContent);
    assert.deepEqual(titles, ['2099/01/01', '2099/02/01 10:00']);
    assert.match(appEl().querySelector('#upcoming').textContent, /予約太郎/);
  });

  test('過去の日付と同じ日時の重複は登録できない', async () => {
    await addViaModal('2000-01-01');
    assert.match(document.body.textContent, /今日より前の日は登録できません/);
    cleanupOverlays();

    await addViaModal('2099-01-01', '10:00');
    await addViaModal('2099-01-01', '10:00');
    assert.match(document.body.textContent, /同じ日時の予約が既にあります/);
    assert.equal((await getClient(client.id)).reservations.length, 1);
    cleanupOverlays();
  });

  test('予約を押すとその日のカルテを作成して開き、2回目は同じカルテを開く', async () => {
    await addViaModal('2099-01-01');
    await nav('#/');
    fireClick(appEl().querySelector('#upcoming .rsv-card'));
    await flush();
    clickByText(document.body, '.modal-foot button', 'OK');
    await flush();

    const [karte] = await listCharts(client.id);
    assert.equal(karte.date, '2099-01-01');
    assert.equal(location.hash, `#/client/${client.id}/chart/${karte.id}`);

    await nav('#/');
    fireClick(appEl().querySelector('#upcoming .rsv-card'));
    await flush();
    assert.equal(location.hash, `#/client/${client.id}/chart/${karte.id}`);
    assert.equal((await listCharts(client.id)).length, 1);
  });

  test('取消で予約が消える', async () => {
    await addViaModal('2099-01-01');
    clickByText(appEl(), 'button', '取消');
    clickByText(document.body, '.modal-foot button', 'OK');
    await flush();

    assert.deepEqual((await getClient(client.id)).reservations, []);
    assert.match(appEl().textContent, /これからの予約はありません/);
  });
});
