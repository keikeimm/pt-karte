# Slack → Claude Code 中継

`#カルテ管理アプリ` の投稿 → この Worker → Claude Code のタスク → 修正して main に push →
GitHub Pages に反映 → 同じスレッドに返信。

このフォルダは公開サイトには含めません。秘密の値はリポジトリにもチャットにも書かないでください。

## 1. Claude Code のタスクを作る
1. https://claude.ai/code/routines で新しいタスクを作る
2. プロンプト: `routine-prompt.md` の中身を貼る
3. リポジトリ: `keikeimm/pt-karte`
4. トリガー: **API** を選んで作成し、Fire URL を控え、トークンを発行してコピー(一度だけ表示)
5. コネクタ: **kusugo のワークスペースの Slack だけ**を残し、他はすべて外す

## 2. Cloudflare Worker を公開する
1. Cloudflare のダッシュボード → Workers & Pages → Worker を作成
2. コードを `worker.js` の中身に置き換えてデプロイ
3. Settings → Variables and Secrets に登録して再デプロイ

| 名前 | 種類 | 値 |
| --- | --- | --- |
| `ROUTINE_FIRE_URL` | Text | 手順1の Fire URL |
| `ROUTINE_TOKEN` | Secret | 手順1のトークン |
| `SLACK_SIGNING_SECRET` | Secret | 手順3の Signing Secret |
| `SLACK_CHANNEL_ID` | Text | `C0BVANBDBMJ` |
| `ALLOWED_USER_IDS` | Text | 依頼できる人の Slack ユーザー ID(カンマ区切り) |

## 3. Slack アプリを作る
1. https://api.slack.com/apps → Create New App → From a manifest → kusugo のワークスペースを選び、
   `slack-manifest.json` を貼る
2. Basic Information の Signing Secret を Worker に登録する
3. Event Subscriptions を On → Request URL に Worker の URL(Verified になることを確認)
4. Subscribe to bot events に `message.channels` を追加して保存
5. Install App でワークスペースに入れる
6. `#カルテ管理アプリ` で `/invite @pt-karte-relay`

## 4. テスト
チャンネルに依頼を書く。動かないときは Worker のログと、タスクの実行履歴を確認する。
