# claude-plugin-mcp-lambda-sample

**スキルとリモートMCPサーバーを1つにまとめた、招待制ログイン付きのClaudeプラグイン**のサンプルです。AWS（Lambda関数URL＋Cognito）に載せ、構成はすべて [AWS CDK](https://docs.aws.amazon.com/cdk/v2/guide/home.html) で書いています。

Claudeにプラグインを1つ入れてログインすると、「注文A-001は出せる？」のような質問に、社内のデータを調べて答えられるようになります（データはサンプルです）。

## 特徴

- **招待した人だけが使える**：利用者は管理者がCognitoで作る。自己登録はできない
- **人によって使えるツールが変わる**：Cognitoのグループで判定する。権限のないツールは一覧にも出ない
- **使わないときの費用はほぼ0円**：常に動くサーバーがない
- **30秒を超える処理も動く**：API Gatewayを使わず、Lambda関数URLで受ける
- **手順を直しても、プラグインを配り直さなくてよい**：スキルは「いつ使うか」だけを持ち、手順は `get_guide` ツールで毎回サーバーから読む

## 仕組み

```mermaid
flowchart LR
  subgraph P[Claudeプラグイン]
    S[スキル<br/>いつ使うか・用語]
    M[.mcp.json<br/>接続先のURL]
  end
  subgraph AWS
    F[Lambda関数URL<br/>MCPサーバー]
    C[Cognito<br/>利用者・グループ]
  end
  S --> M
  M -->|ツールを呼ぶ| F
  M -.->|ブラウザでログイン| C
  F -->|トークンの確認に使う公開鍵| C
```

| 変えるもの | 場所 | 届け方 |
|---|---|---|
| 手順、結果の読み方 | [`app/guides/`](app/guides) | デプロイだけ |
| ツール | [`app/tools.ts`](app/tools.ts) | デプロイだけ |
| スキルを使う場面、用語 | [`plugins/claude/skills/`](plugins/claude/skills) | zipを配り直す |

## 手元で試す（AWSは不要）

Node.js 22以上と [Claude Code](https://code.claude.com/docs) が必要です。

```bash
npm install
npm test
npm run dev
```

`npm run dev` を動かしたまま、別のターミナルで次を実行し、「カッパってまだある？」と聞いてみてください。

```bash
claude --plugin-dir plugins/claude --mcp-config .dev/mcp.json
```

注文も見られる人として試すときは、`MCP_GROUPS=orders npm run dev` で起動します。

## AWSに載せる

1. デプロイする。初めて使うアカウントとリージョンでは、先に `infra/` の中で `npx cdk bootstrap` を1回実行する

   ```bash
   npm run sandbox:deploy
   ```

2. 出力された `McpUrl` を入れて、配布用のzipを作る

   ```bash
   MCP_URL=<McpUrl> npm run plugin:zip
   ```

3. Cognitoの管理画面で利用者を作り、グループ（`viewer`、`orders`、`editor` のどれか）に入れる。グループに入れないと、ログインしてもツールは使えない
4. Claudeデスクトップのプラグイン画面で `dist/` のzipをアップロードし、ログインする

使い終わったら `npm run sandbox:destroy` で消せます。GitHub Actionsでの自動デプロイとzipの公開は、[仕様書の13.3](SPECIFICATION.md#133-github-actions)にあります。

## 使う前に

- **ログインはパスワードだけです。** 実際のデータにつなぐ前に、[`infra/mcp-server.ts`](infra/mcp-server.ts) の `mfa` で2段階認証を必須にするか、会社のアカウントとの連携を検討してください。
- **利用を止めても、最長1時間は使えます。** 発行済みのトークンが切れるまでの時間です。
- **zipには実際の接続先URLが入ります。** 公開の場所に置かないでください。

## 構成

```text
├── app/              MCPサーバー（ツール、手順、認証）
├── infra/            CDK
├── plugins/claude/   Claudeプラグイン（スキル）
├── scripts/          配布用zipの作成
└── SPECIFICATION.md  仕様書（決めたことと理由、確認した結果）
```

## ライセンス

[MIT](LICENSE)
