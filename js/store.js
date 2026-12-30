// クライアント / カルテの CRUD。
import { db, uid } from './data/adapter.js';
import { getTemplate, instantiatePages } from './templates.js';

export function newClient(partial = {}) {
  const now = Date.now();
  return {
    id: uid('c_'),
    memberId: '', // 保存前に nextMemberId() で自動採番する
    name: '',
    kana: '',
    birthday: '',
    sex: '',
    phone: '',
    email: '',
    goal: '',
    startDate: '',
    injuryHistory: '',
    medicalNotes: '',
    exerciseHistory: '',
    emergencyName: '',
    emergencyRelation: '',
    emergencyPhone: '',
    doctor: '',
    memo: '',
    createdAt: now,
    updatedAt: now,
    ...partial,
  };
}

const MEMBER_ID_PREFIX = 'M';
const MEMBER_ID_DIGITS = 5;

// 既存クライアントの会員IDの最大値+1を採番する（例: M00001, M00002, ...）。
// クライアント新規登録時に自動付与する（手入力・編集はさせない）。
export async function nextMemberId() {
  const all = await db.getAll('clients');
  const max = all.reduce((m, c) => {
    const n = parseInt(String(c.memberId || '').replace(/^\D+/, ''), 10);
    return Number.isFinite(n) && n > m ? n : m;
  }, 0);
  return MEMBER_ID_PREFIX + String(max + 1).padStart(MEMBER_ID_DIGITS, '0');
}

export async function listClients() {
  const all = await db.getAll('clients');
  all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return all;
}

export function getClient(id) {
  return db.get('clients', id);
}

export async function saveClient(client) {
  client.updatedAt = Date.now();
  await db.put('clients', client);
  return client;
}

export async function deleteClient(id) {
  const charts = await db.getAllByIndex('charts', 'by_client', id);
  for (const ch of charts) await db.delete('charts', ch.id);
  await db.delete('clients', id);
}

export async function listCharts(clientId) {
  const all = await db.getAllByIndex('charts', 'by_client', clientId);
  all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return all;
}

// role を持たない（＝記入日で管理する）カルテだけを、日付の新しい順で返す。
// カウンセリングシート・注意書きは専用ボタン側にあるためここには含めない。
export async function listKartes(clientId) {
  const all = await listCharts(clientId);
  return all.filter((ch) => !ch.role).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
}

export function getChart(id) {
  return db.get('charts', id);
}

export function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

// ---- 予約 ----
// 予約は顧客レコードの reservations 配列に持つ（{ id, date, time }）。
// 顧客と一緒にバックアップ・削除され、DBの構造変更も要らない。
// 予約の「今日」は端末の現地日付で判定する（UTCだと日本の午前9時前に前日になる）。
export function localTodayISO(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

const byDateTime = (a, b) => (a.date + ' ' + a.time).localeCompare(b.date + ' ' + b.time);

// 今日以降の予約を近い順に返す
export function upcomingReservations(client, today = localTodayISO()) {
  return (client.reservations || []).filter((r) => r.date >= today).sort(byDateTime);
}

// 同じ日時の予約が既にあれば null を返す
export async function addReservation(clientId, { date, time = '' }) {
  const client = await db.get('clients', clientId);
  if (!client) return null;
  const list = client.reservations || [];
  if (list.some((r) => r.date === date && r.time === time)) return null;
  const reservation = { id: uid('r_'), date, time };
  client.reservations = [...list, reservation];
  await saveClient(client);
  return reservation;
}

export async function removeReservation(clientId, reservationId) {
  const client = await db.get('clients', clientId);
  if (!client) return;
  client.reservations = (client.reservations || []).filter((r) => r.id !== reservationId);
  await saveClient(client);
}

// role を持つテンプレート（counseling/precautions）はタイトル固定・日付なし。
// role を持たないテンプレート（karte）は記入日（date）で管理する。
export async function createChart(clientId, templateId, date) {
  const tpl = getTemplate(templateId);
  if (!tpl) throw new Error('unknown template: ' + templateId);
  const now = Date.now();
  const chart = {
    id: uid('k_'),
    clientId,
    templateId,
    role: tpl.role || null,
    title: tpl.role ? tpl.name : null,
    date: tpl.role ? null : date || todayISO(),
    createdAt: now,
    updatedAt: now,
    pages: instantiatePages(tpl),
  };
  await db.put('charts', chart);
  await touchClient(clientId);
  return chart;
}

export async function saveChart(chart) {
  chart.updatedAt = Date.now();
  await db.put('charts', chart);
  await touchClient(chart.clientId);
  return chart;
}

export async function deleteChart(chart) {
  await db.delete('charts', chart.id);
  await touchClient(chart.clientId);
}

async function touchClient(clientId) {
  const c = await db.get('clients', clientId);
  if (c) {
    c.updatedAt = Date.now();
    await db.put('clients', c);
  }
}

// role（counseling / precautions）を持つ既存カルテを探す
export async function findChartByRole(clientId, role) {
  const all = await db.getAllByIndex('charts', 'by_client', clientId);
  return all.find((ch) => ch.role === role) || null;
}

// 同じクライアントの他のカルテ（karte）が既にその記入日を使っていないか確認する。
// excludeChartId には（日付変更中の）自分自身のidを渡して除外できる。
export async function isKarteDateTaken(clientId, date, excludeChartId) {
  const kartes = await listKartes(clientId);
  return kartes.some((k) => k.date === date && k.id !== excludeChartId);
}
