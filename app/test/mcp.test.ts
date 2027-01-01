import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey } from 'jose';
import { getGuide, MIN_SKILL_VERSION, TOPICS } from '../guides/index.js';

// Cognitoの公開鍵だけを手元の偽物に置き換え、Lambdaのハンドラーをそのまま呼ぶ
const BASE = 'https://example.lambda-url.ap-northeast-1.on.aws';
let server: Server, issuer: string, good: CryptoKey, bad: CryptoKey, handler: typeof import('../handler.js').handler;

before(async () => {
  const pair = await generateKeyPair('RS256');
  good = pair.privateKey;
  bad = (await generateKeyPair('RS256')).privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  server = createServer((_req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ keys: [jwk] }));
  }).listen(0);
  issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}/pool`;
  process.env.ISSUER = issuer;
  ({ handler } = await import('../handler.js'));
});
after(() => server.close());

function token(claims: Record<string, unknown> = {}, key = good, exp: number | string = '1h') {
  return new SignJWT({
    iss: issuer, aud: `${BASE}/mcp`, sub: 'u1', username: 'demo', token_use: 'access', scope: 'openid',
    client_id: 'https://claude.ai/oauth/claude-code-client-metadata', 'cognito:groups': ['viewer'], ...claims,
  }).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuedAt().setExpirationTime(exp).sign(key);
}

async function http(method: string, path: string, bearer?: string, body?: unknown, extra: Record<string, string> = {}) {
  const event = {
    version: '2.0', rawPath: path, rawQueryString: '', isBase64Encoded: true,
    headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json', ...(bearer && { authorization: `Bearer ${bearer}` }), ...extra },
    requestContext: { domainName: new URL(BASE).host, http: { method, path } },
    body: body && Buffer.from(JSON.stringify(body)).toString('base64'),
  };
  return (await handler(event as never)) as { statusCode: number; headers: Record<string, string>; body: string };
}
async function rpc(bearer: string | undefined, method: string, params: object = {}) {
  const res = await http('POST', '/mcp', bearer, { jsonrpc: '2.0', id: 1, method, params });
  const data = res.body.match(/^data: (.*)$/m)?.[1] ?? res.body;
  return { ...res, json: data ? JSON.parse(data) : undefined };
}
const names = async (bearer: string) => (await rpc(bearer, 'tools/list')).json.result.tools.map((t: { name: string }) => t.name).sort();

test('トークンなしは401で、案内先を返す', async () => {
  const res = await rpc(undefined, 'tools/list');
  assert.equal(res.statusCode, 401);
  assert.match(res.headers['www-authenticate'], /resource_metadata="https:\/\/example\.lambda-url\..*\/\.well-known\/oauth-protected-resource\/mcp"/);
});
test('案内は認証なしで読める', async () => {
  const res = await http('GET', '/.well-known/oauth-protected-resource/mcp');
  assert.equal(res.statusCode, 200);
  assert.deepEqual(JSON.parse(res.body), { resource: `${BASE}/mcp`, authorization_servers: [issuer], scopes_supported: ['openid'], bearer_methods_supported: ['header'] });
});
test('置いていないパスは404', async () => {
  for (const path of ['/register', '/authorize', '/token']) assert.equal((await http('GET', path)).statusCode, 404);
});
test('不正なトークンはすべて401', async () => {
  const bads = [
    token({ aud: 'https://other.example/mcp' }), token({ iss: 'https://other.example' }), token({ token_use: 'id' }),
    token({}, bad), token({}, good, Math.floor(Date.now() / 1000) - 60),
  ];
  for (const t of bads) assert.equal((await rpc(await t, 'tools/list')).statusCode, 401);
});
test('ヘッダーで別のURLを名乗っても、宛先の確認と案内は変わらない', async () => {
  const fake = { host: 'evil.example', 'x-forwarded-host': 'evil.example', forwarded: 'host=evil.example' };
  const list = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} };
  assert.equal((await http('POST', '/mcp', await token({ aud: 'https://evil.example/mcp' }), list, fake)).statusCode, 401);
  const res = await http('GET', '/.well-known/oauth-protected-resource/mcp', undefined, undefined, fake);
  assert.equal(JSON.parse(res.body).resource, `${BASE}/mcp`);
});
test('グループごとに見えるツールが変わる', async () => {
  const everyone = ['build_report', 'get_guide', 'get_stocks', 'search_products', 'whoami'];
  assert.deepEqual(await names(await token()), everyone);
  assert.deepEqual(await names(await token({ 'cognito:groups': ['orders'] })), [...everyone, 'list_orders'].sort());
  assert.deepEqual(await names(await token({ 'cognito:groups': undefined })), []);
});
test('権限のないツールは呼んでも実行されない', async () => {
  const ng = await rpc(await token(), 'tools/call', { name: 'list_orders', arguments: {} });
  assert.doesNotMatch(ng.body, /A-001/);
  const ok = await rpc(await token({ 'cognito:groups': ['orders'] }), 'tools/call', { name: 'list_orders', arguments: {} });
  assert.match(ok.body, /A-001/);
});
test('35秒かかるツールが最後まで返る', async () => {
  const started = Date.now();
  const res = await rpc(await token(), 'tools/call', { name: 'build_report', arguments: { seconds: 35 } });
  assert.match(res.body, /outOfStock/);
  assert.ok(Date.now() - started >= 35_000);
});
test('商品検索と在庫がサンプルデータを返す', async () => {
  const call = async (name: string, args: object) =>
    JSON.parse((await rpc(await token(), 'tools/call', { name, arguments: args })).json.result.content[0].text);
  assert.deepEqual((await call('search_products', { keyword: 'ワーク' })).map((p: { code: string }) => p.code), ['P-001', 'P-002']);
  assert.deepEqual(await call('get_stocks', { codes: ['P-002', 'X'] }), [{ code: 'P-002', stock: 0 }, { code: 'X', stock: null }]);
});
test('手順は最新を返し、古いスキルにだけ入れ直しを案内する', async () => {
  const guide = async (args: object) =>
    JSON.parse((await rpc(await token(), 'tools/call', { name: 'get_guide', arguments: args })).json.result.content[0].text);
  const latest = await guide({ topic: 'stock-check', skill_version: MIN_SKILL_VERSION });
  assert.match(latest.guide, /# 在庫確認[^]*# 共通ルール/);
  assert.equal(latest.notice, undefined);
  assert.equal((await guide({ topic: 'common' })).notice, undefined);
  assert.equal((await guide({ topic: 'common', skill_version: '0.10.0' })).notice, undefined);
  assert.match((await guide({ topic: 'common', skill_version: '0.1.0' })).notice, /入れ直してください/);
});
test('スキル・手順・ツールの食い違いがない', async () => {
  const plugin = new URL('../../plugins/claude/', import.meta.url);
  const { version } = JSON.parse(readFileSync(new URL('.claude-plugin/plugin.json', plugin), 'utf8'));
  const tools = await names(await token({ 'cognito:groups': ['editor'] }));
  // `get_stocks` のように「_」を含む名前か、whoami をツール名とみなす
  const check = (where: string, text: string) => {
    for (const [, name] of text.matchAll(/`(?:sample-mcp:)?([a-z]+(?:_[a-z]+)+|whoami)`/g)) assert.ok(tools.includes(name), `${where} に存在しないツール名: ${name}`);
  };
  for (const topic of TOPICS) check(`手順書 ${topic}`, getGuide(topic).guide);
  for (const skill of readdirSync(new URL('skills/', plugin))) {
    const text = readFileSync(new URL(`skills/${skill}/SKILL.md`, plugin), 'utf8');
    assert.ok(text.includes('get_guide') && text.includes(`skill_version: "${version}"`), `${skill} がget_guideを呼ばないか、版が違う`);
    check(`スキル ${skill}`, text);
  }
});
test('変更通知の待ち受けは、つなぎっぱなしにせずすぐ断る', { timeout: 5000 }, async () => {
  const version = '2026-07-28';
  const send = async (method: string, params: object = {}) => {
    const _meta = {
      'io.modelcontextprotocol/protocolVersion': version, 'io.modelcontextprotocol/clientCapabilities': {},
      'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
    };
    const res = await http('POST', '/mcp', await token(), { jsonrpc: '2.0', id: 1, method, params: { ...params, _meta } },
      { 'mcp-protocol-version': version, 'mcp-method': method });
    return JSON.parse(res.body.match(/^data: (.*)$/m)?.[1] ?? res.body);
  };
  assert.equal((await send('server/discover')).result.capabilities.tools.listChanged, false);
  assert.match((await send('subscriptions/listen', { notifications: { toolsListChanged: true } })).error.message, /limit/i);
});
