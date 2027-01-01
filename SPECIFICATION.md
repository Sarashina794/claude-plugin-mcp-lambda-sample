# 仕様書：招待制ログイン付きClaudeプラグイン（MCP＋スキル）

| 項目 | 内容 |
|---|---|
| 更新日 | 2026-12-31 |
| 状態 | 検証用環境をAWSに作り、Claudeデスクトップアプリと Claude Code からのログインとツールの実行を確認済み。残りは12.2 |
| 目的 | 動くサンプルとして公開する |

`example.lambda-url.ap-northeast-1.on.aws` は仮の値。実際のURL、アカウントID、鍵はこのリポジトリに書かない。

## 1. 作るもの

Claudeにプラグインを1つ入れるだけで、次の2つが同時に使える状態にする。

- **スキル**：いつ使うかと、サーバーにある手順の読み方（`skills/*/SKILL.md`）
- **リモートMCPサーバー**：実際に処理するツール（`https://example.lambda-url.ap-northeast-1.on.aws/mcp`）

利用者は初回にブラウザでログインする。プラグインの中に鍵やOAuthの設定は入れない。

| 段階 | 内容 |
|---|---|
| 第1段階 | Claude（Web・デスクトップ・スマホ・Claude Code）から、読み取りツールを使う |
| 第2段階 | 書き込みツールと、EC2など既存システムへの接続 |

含まないもの：一般公開、誰でも登録できるサインアップ、本番の業務データとの接続、会社ごとのデータ分離。

## 2. 決定事項

| # | 決定 | 理由 |
|---|---|---|
| D1 | 構成はAWS CDKだけで書く | Lambda、Cognito、あとから足すEC2との接続を、1つのTypeScriptのコードで管理できる。AWS CDK Blocksを使わない理由は3.1 |
| D2 | MCPサーバーの入口はLambda関数URLにする | API Gatewayは標準で29秒で切れる。関数URLはLambdaの上限（30分）まで待て、待機中の費用もかからない |
| D3 | MCPサーバーはTypeScriptで書く | 構成（CDK）と同じ言語にそろえる |
| D4 | ログインはCognitoの通常のユーザーログイン。自己登録は無効 | 使える人を、管理者が作ったアカウントに限る |
| D5 | 権限はCognitoのグループで判定する | スコープだけでは「その人に許しているか」を判定できない |
| D6 | DCR（クライアントの自動登録）を使わず、CIMDでつなぐアプリのURLを登録する | つなぐアプリはClaudeだけで、登録なしで使える仕組みが要らない |
| D7 | アプリの種類は守りとして使わない。守りはD4とD5の2つ | 人のログインと権限で、誰が何をできるかを決められる |
| D8 | 関数URLの認証は `NONE` にし、トークンはサーバーの中で確認する | もう一方の `AWS_IAM` はAWSの署名が必要で、Claudeからは呼べない |
| D9 | つなぐアプリはClaudeだけにする | ChatGPTは8章の理由で対象外 |
| D10 | 独自ドメイン、WAF、NAT Gatewayを使わない。同時実行数に上限を付ける | 費用を抑える。URLは誰でも呼べるので、課金の上限は作る |

## 3. 構成

```mermaid
flowchart LR
  subgraph U[利用者]
    C[Claude<br/>プラグイン]
    B[ブラウザ]
  end
  subgraph AWS[AWS（CDKの1スタック）]
    URL[Lambda関数URL<br/>HTTPS]
    FN[Lambda<br/>MCPサーバー]
    COG[Cognito<br/>ユーザー・グループ・CIMDポリシー]
    CW[CloudWatch Logs]
  end
  C -->|/mcp, /.well-known| URL --> FN
  C -.ログイン画面を開く.-> B
  B <-->|ログイン| COG
  C <-->|トークンの取得・更新| COG
  FN -->|公開鍵を取得| COG
  FN -->|監査ログ| CW
```

### 3.1 構成の書き方

すべてAWS CDKで書く。入口は `infra/app.ts`、中身は `infra/mcp-server.ts`。

| 環境 | スタック名 | スタックを消したとき |
|---|---|---|
| 検証用（既定） | `mcp-plugin-sandbox` | 利用者の情報も消える |
| 本番用（`-c stage=production`） | `mcp-plugin-production` | 利用者の情報は残る |

AWS CDK Blocksは使わない。標準の入口（API Gateway）が29秒で切れるため約60秒の `build_report` を動かせず、MCPサーバーとCognitoをCDKで書くことになる。残るのはスタックの作成とデプロイだけで、一方でBlocksは未使用のAPI GatewayやS3を作り、比べた時点で、リソースが18個で済むところが77個になっていた。

### 3.2 リソース

| リソース | 設定 |
|---|---|
| Lambda（MCPサーバー） | Node.js 24、arm64、メモリ1 GB、タイムアウト240秒 |
| 関数URL | 認証 `NONE`、応答はまとめて返す方式（`BUFFERED`） |
| 予約済同時実行数 | 20。Claudeはツールを同時に5つほど呼ぶことがある。超えた分は429になる。アカウント全体の上限が小さいと設定できないので、その場合は引き上げを申請する |
| Cognito | 5章 |
| CloudWatch Logs | 保存期間は7日 |

### 3.3 1回のデプロイで終わる仕組み

MCPのURLは、Cognitoのリソースサーバーとサーバー自身の両方に必要になる。

- **Cognito**：関数URLの値を、同じスタックの中でそのまま渡す。
- **サーバー**：自分の環境変数に自分のURLを入れると循環参照になる。そこで、AWSがリクエストに入れる `requestContext.domainName` から組み立てる。利用者が書けるヘッダーは使わない。独自ドメインを前に置くときは値が変わるので、環境変数で渡す形に直す。

手作業でURLを写すのは、プラグインの `.mcp.json` だけになる。関数URLは消さない限り変わらない。

### 3.4 費用

| 使い方 | 計算 | 月額 |
|---|---|---|
| 使わない | 待機中のLambdaに課金なし | ほぼ0ドル |
| 短い処理（1秒）1,000回＋60秒の処理100回 | 7,000 GB秒×0.0000133334ドル | 約0.1ドル（無料枠の40万GB秒に収まれば0ドル） |

単価は米国リージョンのもの。東京の単価は構築時に確認する。ログ、通信量、Cognitoの利用者数による課金は別。

### 3.5 ECSに移る目安

次のどれかに当てはまったら、MCPサーバーをECSに移すことを検討する。`app/app.ts` はLambdaに依存しないので、そのまま使える。

- 1回の処理が30分を超える
- 60秒の処理が月に約5万回を超える（費用が、ECS＋ALBの約40ドルと並ぶ）
- 起動の待ち時間を許容できない

## 4. エンドポイント

### 4.1 自分たちのサーバー

| メソッド | パス | 役割 | 認証 |
|---|---|---|---|
| POST | `/mcp` | MCP本体（Streamable HTTP、ステートレス） | Bearer必須。なければ401 |
| GET | `/.well-known/oauth-protected-resource/mcp` | ログイン先（Cognito）を案内 | なし |

それ以外は404。`/authorize`、`/token`、`/register` は置かない。

### 4.2 Cognitoが提供するもの

| パス | 役割 |
|---|---|
| `https://cognito-idp.<リージョン>.amazonaws.com/<プールID>/.well-known/openid-configuration` | 認可・トークンのURLを案内 |
| 同 `/.well-known/jwks.json` | トークン検証用の公開鍵 |
| `https://<Cognitoのドメイン>/oauth2/authorize` | 認可の開始とログイン画面 |
| `https://<Cognitoのドメイン>/oauth2/token` | トークンの発行と更新 |

### 4.3 一致させる値

次の3つは、どれも `<関数URL>/mcp` で完全に一致させる。ずれるとログインか接続が失敗する。構成コードが同じ値から作るので、通常はずれない。

1. サーバーの案内の `resource`
2. Cognitoのリソースサーバーの識別子
3. トークンを確認するときの `aud`

### 4.4 401のヘッダー名が変わる問題

関数URLは、応答の `WWW-Authenticate` を `x-amzn-Remapped-www-authenticate` に変える。止める設定はない。

- **Claude**：案内のヘッダーがなくても、`/.well-known/oauth-protected-resource/mcp` を自分で探すと公式ドキュメントにある。実機でもつながった。
- **つながらない場合**：関数URLの前にCloudFrontを置き、`/mcp` の応答にヘッダーを付け直す。応答待ちの上限は標準30秒、設定で120秒になる。

## 5. 認証と権限

| 関門 | 内容 | 担当 | 外れたとき |
|---|---|---|---|
| 人 | 管理者が作ったアカウントでログインできる | Cognito | ログイン画面で止まる |
| 操作 | 所属グループに、そのツールの権限がある | MCPサーバー | ツールが一覧に出ず、呼んでも実行されない |

### 5.1 Cognitoの設定

| 項目 | 値 |
|---|---|
| プラン | Essentials（CIMDとリソース指定に必要） |
| ログイン画面 | マネージドログイン |
| ログインID | ユーザー名かメールアドレス |
| 自己登録 | 無効 |
| MFA | なし。ログインはパスワードだけ |
| アプリクライアント | 1つ。シークレットなし、認可コードフロー、スコープは `openid` |
| リソースサーバー | 識別子は `<関数URL>/mcp` |
| グループ | `viewer`、`orders`、`editor` |

CIMDポリシーに登録するURL：

| 使い方 | URL |
|---|---|
| Web・デスクトップ・スマホ | `https://claude.ai/oauth/mcp-oauth-client-metadata` |
| Claude Code | `https://claude.ai/oauth/claude-code-client-metadata` |

### 5.2 ログインの流れ

```mermaid
sequenceDiagram
  participant C as Claude
  participant B as ブラウザ
  participant S as MCPサーバー（Lambda）
  participant G as Cognito
  C->>S: POST /mcp（トークンなし）
  S-->>C: 401
  C->>S: GET /.well-known/oauth-protected-resource/mcp
  S-->>C: ログイン先はCognito
  C->>G: GET openid-configuration
  C->>B: ログイン画面を開く
  B->>G: 認可（ClaudeのURL、PKCE、宛先＝/mcp）
  G->>G: CIMDポリシーと照合
  B->>G: ログイン
  G-->>B: 認可コード
  B->>C: 認可コード
  C->>G: コードをトークンに交換
  G-->>C: アクセストークン＋更新トークン
  C->>S: POST /mcp（Bearer）
  S->>S: 署名・発行元・宛先・期限・種類・グループを確認
  S-->>C: 結果
```

### 5.3 トークン

| 種類 | 期限 | 備考 |
|---|---|---|
| アクセストークン | 1時間 | `/mcp` の呼び出しに付ける |
| 更新トークン | 30日 | 切れたら再ログイン。自動更新される |

- 置き場所は、Web・デスクトップの通常のチャットではAnthropic側の保管庫、Claude Codeでは利用者のPC内。両方を使う人は、それぞれでログインする。
- サーバーはトークンを保存しない。
- **利用を止めるとき**は、Cognitoのアカウントを無効化し、更新トークンを失効させる。発行済みのアクセストークンは最長1時間通る。

### 5.4 グループ

| グループ | 使えるもの |
|---|---|
| `viewer` | 商品・在庫の参照、集計 |
| `orders` | 上に加えて、注文の参照 |
| `editor` | 上に加えて、更新（第2段階） |

判定はリクエストのたびにサーバー側で行う。スキルに書いた注意書きは防御とみなさない。

## 6. ツール

誰でも再現できるよう、サンプルデータを返す。

| ツール | 表示名 | 内容 | グループ | 段階 |
|---|---|---|---|---|
| `whoami` | ログイン中の利用者を確認 | 利用者名とグループを返す | 全グループ | 1 |
| `get_guide` | 最新の手順を読む | 在庫確認や注文確認の手順を返す。スキルが古ければ入れ直しを案内する | 全グループ | 1 |
| `search_products` | 商品を検索 | 商品名か商品コードで検索 | 全グループ | 1 |
| `get_stocks` | 在庫を調べる | 商品コードごとの在庫数。最大50件 | 全グループ | 1 |
| `list_orders` | 注文の一覧を見る | 注文番号、出荷状況、商品と数量 | `orders`、`editor` | 1 |
| `build_report` | 集計レポートを作る | 約60秒かかる集計。29秒を超えても切れないことを示す | 全グループ | 1 |
| `update_item` | 商品情報を更新 | 商品情報の更新 | `editor` | 2 |

- 読み取りツールには `readOnlyHint: true` を付ける。書き込みツールには `destructiveHint: true` を付け、実行前に確認が出るようにする。ヒントは権限の代わりにはならない。
- claude.aiとデスクトップは、ツール1回を240秒で打ち切る。1回の処理は200秒以内にする。
- 200秒を超える処理は、受付番号を返すツールと結果を取るツールに分け、SQSと別のLambdaで実行する。
- 結果は1回6 MBまで。大きな結果は件数を絞る。

## 7. プラグイン

```text
plugins/claude/
├── .claude-plugin/plugin.json
├── .mcp.json                 接続先のURLだけ。配布用のzipを作るときに足す
└── skills/
    └── sample-mcp/SKILL.md   いつ使うか、get_guideの呼び方、用語
```

- `.mcp.json` に `oauth` や鍵を書かない。実際のURLが入るので、`plugins/claude/` には置かず、コミット対象外の `dist/` で足す（13.2）。
- 引数の説明はツール定義に、手順と判断基準は `app/guides/` に置く。スキルには、いつ使うかと、`get_guide` で最新の手順を読むこと、用語や社内の呼び方のようにめったに変わらない知識、つながらないときの案内だけを書く。価格、担当者、締め時間のように変わりうるものは `app/guides/` かツールに置く。
- スキルは1つにまとめる。どの手順を読むかは、`get_guide` の `topic` の説明からClaudeが選ぶ。

### 7.1 更新の届け方

| 変えるもの | 場所 | 届け方 |
|---|---|---|
| 手順、結果の読み方 | `app/guides/` | デプロイだけ。次の利用から全員に届く |
| ツール | `app/tools.ts` | デプロイだけ |
| スキルを使う場面、`get_guide` の呼び方 | `plugins/claude/skills/` | zipを配り直す |

- スキルを配り直すときは、`plugin.json` と各スキルの `skill_version` を同じ版に上げる。古い版の人に入れ直しを案内するときは、`app/guides/index.ts` の `MIN_SKILL_VERSION` も上げる。
- 入れ直しは自動では行われない。案内を見た本人が入れ直す。
- `get_guide` は必ず呼ばれるとは限らない。守らせる制限はサーバーの権限で行う。
- スキルや手順に書いたツール名が実在するか、版がそろっているかは `npm test` で確認する。
- 最上位に `bin/` を置かない（claude.aiが受け付けない）。

## 8. 対象外：ChatGPT

2026-12-31に試したところ、ChatGPTのログインはCognitoの入口で断られた（`invalid_request`）。CognitoのCIMDは秘密鍵を使わない方式だけに対応し、ChatGPTは秘密鍵を使う方式を指定しているためとみられる。つなぐには専用のアプリクライアントの登録が要るので、対象から外した。

## 9. EC2などへの接続と書き込み（第2段階）

### 9.1 VPCの中のEC2につなぐ

| 方式 | 内容 | 追加費用 | 判断 |
|---|---|---|---|
| A | VPCの中に接続専用の小さいLambdaを置き、MCPサーバーから呼び出す | ほぼなし | **第一候補** |
| B | MCPサーバー自体をVPCに入れる | NAT Gatewayが必要。月約45ドル | 代替案 |
| C | EC2側にHTTPSの公開APIがあれば、それを呼ぶ | なし | 公開済みなら最も簡単 |

BでNATが必要になるのは、MCPサーバーがCognitoの公開鍵を読みに、VPCの外へ出るため。Aなら、外に出るのはVPCの外にあるMCPサーバーだけで、接続専用のLambdaは中のEC2とだけ通信する。

`McpServer` は `vpc` を渡せばBの形になる。構成の生成までは確認済み。既存のVPCを使うときは `ec2.Vpc.fromLookup` で参照する。

### 9.2 書き込みツールの決まり

- `idempotency_key` を必須にする。同じキーの2回目は実行せず、前回の結果を返す。記録にはDynamoDBを使う。
- 実行前に変更内容を返す `dry_run` を用意する。
- 既存システムの鍵はSecrets Managerに置く。

## 10. リポジトリの構成

```text
├── SPECIFICATION.md
├── infra/                   CDKはすべてここ
│   ├── app.ts               入口。スタックと環境の切り替え
│   ├── mcp-server.ts        Cognito、Lambda、関数URL
│   ├── github.ts            GitHub Actionsがデプロイに使うロール（13.3）
│   └── cdk.json
├── app/                     アプリはすべてここ
│   ├── handler.ts           Lambdaの入口
│   ├── app.ts               本体（Lambdaに依存しない）
│   ├── auth.ts              トークンの確認
│   ├── tools.ts             ツールと権限、監査ログ
│   ├── guides/              スキルの手順の本文。テーマごとに1ファイル。index.tsに一覧と必要な版
│   ├── data.ts              サンプルデータ
│   ├── dev.ts               手元で起動するときの入口（Lambdaには入らない）
│   └── test/mcp.test.ts
├── plugins/claude/          Claude用プラグイン
├── scripts/plugin-zip.sh    配布用のzipを作る
└── .github/workflows/       deploy.yml（デプロイ）、release.yml（zipの公開）
```

- `infra/` から `app/` への参照は、`infra/mcp-server.ts` が `app/handler.ts` を指す1か所だけ。`app/` から `infra/` は参照しない。
- コマンドはルートで `npm run …` を使う。`cdk` を直接呼ぶときは `infra/` の中で実行する。

| 対象 | 選定 |
|---|---|
| 構成 | AWS CDK 2系 |
| サーバー | TypeScript、`@modelcontextprotocol/server` 2.6.0、`jose`、`zod` |
| 実行環境 | Node.js 24（手元は22以上） |
| リージョン | `ap-northeast-1`（仮） |

## 11. ログと監査

ツールを実行するたびに、利用者ID、接続元のアプリ、ツール名、結果（成功か失敗か）、所要時間を1行のJSONで残す。日時とリクエストIDはLambdaが付ける。

トークン、パスワード、ツールの引数と結果は記録しない。

## 12. 確認

### 12.1 手元で確認済み

`npm test`（12件）で、公開鍵を手元の偽物に置き換え、Lambdaの入口から呼んで確認した。

| 確認したこと | 結果 |
|---|---|
| トークンなし | 401と案内先URL |
| 宛先違い、発行元違い、IDトークン、期限切れ、署名違い | すべて401 |
| ヘッダーで別のURLを名乗る | 宛先の確認も案内も変わらない |
| グループごとのツール一覧 | `viewer` に `list_orders` が出ない。グループ未所属は0件 |
| 権限のないツールの呼び出し | 実行されない |
| 35秒かかるツール | 最後まで返る |
| 変更通知の待ち受け（`subscriptions/listen`） | つなぎっぱなしにせず、すぐ断る |
| 手順の取得 | 最新の手順が返る。古い版のスキルにだけ入れ直しを案内する |
| 構成の生成（`npm run synth`） | 成功。循環参照なし |
| プラグインの検証 | 合格 |
| `npm run dev` にClaude Codeから接続 | スキルとツールが動く。`viewer` は注文を見られず、`orders` は見られる |

`npm run synth` では、`AWS::Cognito::CIMDPolicy` が未知の種類だという警告が出る。CDKの検査用データが新しいリソースに追いついていないためで、公式のリファレンスには載っている。

### 12.2 AWSで確認すること

第1段階：

- [x] A1 トークンなしの `/mcp` が401を返し、案内が認証なしで読める
- [ ] A2 アカウントがない人はログインできず、自分でアカウントも作れない
- [x] A3 デスクトップアプリとClaude Codeでログインし、`whoami` が正しい利用者を返す（Web版は未確認）
- [ ] A4 グループ未所属の人は、ログインしてもツールを使えない
- [x] A5 `viewer` は `list_orders` を使えない
- [x] A6 `build_report` が約60秒かかっても、最後まで結果を返す
- [x] A7 久しぶりの呼び出しでも、5秒以内に応答が始まる（Claudeはログイン関連の応答を10秒で打ち切る）。初回で約1秒
- [ ] A8 プラグインを入れるだけで、スキルとMCPの両方が認識され、表示名が日本語で出る
- [x] A9 アクセストークンが切れたあと、再ログインなしで使い続けられる
- [x] A10 アカウントを止めて更新トークンを失効させると、1時間以内に使えなくなる（ログインから約1時間で、更新を断られて止まった）

## 13. 手順

```bash
npm install
npm test                    # 手元のテスト
npm run dev                 # 手元で起動。AWSは使わない
npm run synth               # 構成の生成だけ。AWSには触れない
npm run sandbox:deploy      # 検証用の環境を作る
npm run sandbox:destroy     # 検証用の環境を消す
```

### 13.1 手元で起動する

`npm run dev` を動かしたまま、別のターミナルで次を実行する。

```bash
claude --plugin-dir plugins/claude --mcp-config .dev/mcp.json
```

- 既定のグループは `viewer`。変えるときは `MCP_GROUPS=orders npm run dev` とする。
- Cognitoの代わりに、起動のたびに作る使い捨ての鍵でトークンを発行し、`.dev/mcp.json` に書く（コミット対象外）。再起動したら、Claude Codeも開き直す。
- トークンの検証、権限、ツールは本番と同じコードを通る。ログイン画面、CIMD、Lambdaの動作は確認できない。

### 13.2 デプロイ

初めて使うAWSアカウントとリージョンでは、先に1回だけ `infra/` の中で `npx cdk bootstrap` を実行する。

デプロイ後の設定：

1. Claude用プラグインのzipを作る。`dist/sample-mcp-claude-plugin-<版>.zip` ができる。GitHubで作るときは13.3

   ```bash
   MCP_URL=<McpUrl> npm run plugin:zip
   ```

2. Cognitoの管理画面で利用者を作り、グループに入れる
3. A1〜A10を確認する

関数URLは公開されたままになるので、検証が終わったら消す。本番用（`npm run deploy`）では、スタックを消しても利用者の情報が残る。

### 13.3 GitHub Actions

| きっかけ | すること |
|---|---|
| `main` へのpush（コードの変更時） | テストのあと、検証用環境へデプロイし、トークンなしの呼び出しが401になるか確認する |
| プルリクエスト | テストだけ |
| `v0.3.0` のようなタグ | テストのあと、Claude用プラグインのzip（`sample-mcp-claude-plugin-0.3.0.zip`）を作り、入れ方の説明を付けてReleaseに載せる。タグと `plugin.json` の版が違えば失敗する |

- 本番用（`stage=production`）は自動ではデプロイしない。
- AWSの鍵はGitHubに保存しない。実行のたびに、`infra/github.ts` で作ったロールへ一時的にログインする。使えるのは、このリポジトリの `main` だけ。
- このロールは、CDKが用意したロールを通じてアカウント全体を変更できる。`main` に書き込める人を絞る。
- Releaseのzipには実際のURLが入る。公開リポジトリではタグを付けず、非公開のリポジトリで使う。
- デプロイは、GitHubのVariablesに `DEPLOY_ENABLED` = `true` を登録したときだけ動く。

最初に1回だけ行う設定：

1. リポジトリの識別名を調べる。`sub_claim_prefix` の値に `:ref:refs/heads/main` を付けたものが `subject` になる

   ```bash
   gh api repos/{owner}/{repo}/actions/oidc/customization/sub
   ```

2. ロールを作る。アカウントに、GitHubのOIDCプロバイダー（`token.actions.githubusercontent.com`）が登録済みであること

   ```bash
   npm run github:deploy -- -c subject=<subject>
   ```

3. GitHubのSecretsに、`AWS_DEPLOY_ROLE_ARN`（2の出力）と `MCP_URL`（デプロイの出力）を登録し、Variablesに `DEPLOY_ENABLED` = `true` を登録する

## 14. 参考

- [AWS CDK](https://docs.aws.amazon.com/cdk/v2/guide/home.html)
- [Lambda：関数URLの認証](https://docs.aws.amazon.com/lambda/latest/dg/urls-auth.html)
- [Lambda：上限](https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html)
- [CloudFormation：AWS::Cognito::CIMDPolicy](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-cognito-cimdpolicy.html)
- [Cognito：Client ID metadata documents](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-client-id-metadata.html)
- [Claude：Authentication for connectors](https://claude.com/docs/connectors/building/authentication.md)
- [Claude Code：Plugin manifest reference](https://code.claude.com/docs/en/plugins-reference)
