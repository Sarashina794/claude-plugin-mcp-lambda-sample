// 手元でMCPサーバーを起動する。AWSは使わない。
// Cognitoの代わりに、起動のたびに作る使い捨ての鍵でトークンを発行する。トークンの検証は本番と同じコードを通る。
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createApp } from './app.js';

const port = Number(process.env.PORT ?? 8787);
const groups = (process.env.MCP_GROUPS ?? 'viewer').split(',').filter(Boolean);
const baseUrl = `http://127.0.0.1:${port}`;
const issuer = `${baseUrl}/local-issuer`;

const { publicKey, privateKey } = await generateKeyPair('RS256');
const key = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: 'local', alg: 'RS256' }] });
const app = createApp({ baseUrl, issuer, key });

const token = await new SignJWT({
  token_use: 'access', scope: 'openid', client_id: 'local-dev', username: 'local-user', 'cognito:groups': groups,
}).setProtectedHeader({ alg: 'RS256', kid: 'local' })
  .setIssuer(issuer).setAudience(`${baseUrl}/mcp`).setSubject('local-user').setIssuedAt().setExpirationTime('8h').sign(privateKey);

const server = createServer(async (req, res) => {
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
    const response = await app(new Request(`${baseUrl}${req.url}`, {
      method: req.method, headers: req.headers as Record<string, string>, body: hasBody ? Buffer.concat(chunks) : undefined,
    }));
    res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
    res.end(await response.text());
  } catch (error) {
    console.error(error);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});

// 外からつながらないよう、自分のPCの中だけで待ち受ける
server.listen(port, '127.0.0.1', async () => {
  const config = { mcpServers: { 'sample-mcp': { type: 'http', url: `${baseUrl}/mcp`, headers: { Authorization: `Bearer ${token}` } } } };
  await mkdir('.dev', { recursive: true });
  await writeFile('.dev/mcp.json', JSON.stringify(config, null, 2), { mode: 0o600 });
  console.log(`MCPサーバー: ${baseUrl}/mcp（グループ: ${groups.join(', ') || 'なし'}）`);
  console.log('別のターミナルで: claude --plugin-dir plugins/claude --mcp-config .dev/mcp.json');
});
