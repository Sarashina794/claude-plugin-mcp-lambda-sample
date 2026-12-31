import { createMcpHandler, requireBearerAuth } from '@modelcontextprotocol/server';
import type { JWTVerifyGetKey } from 'jose';
import { cognitoVerifier } from './auth.js';
import { buildServer } from './tools.js';

const METADATA_PATH = '/.well-known/oauth-protected-resource/mcp';

/** リクエストを受けてレスポンスを返す本体。Lambdaに依存しないので、手元でもそのまま動く。 */
export function createApp(config: { baseUrl: string; issuer: string; key: JWTVerifyGetKey }) {
  const resource = `${config.baseUrl}/mcp`;
  // Lambdaは応答をまとめて返すので、終わらない通知の待ち受け（subscriptions/listen）は受け付けない
  const mcp = createMcpHandler((ctx) => buildServer(ctx.authInfo), { maxSubscriptions: 0 });
  const gate = requireBearerAuth({
    verifier: cognitoVerifier(config.issuer, resource, config.key),
    resourceMetadataUrl: `${config.baseUrl}${METADATA_PATH}`,
  });

  return async (request: Request): Promise<Response> => {
    const { pathname } = new URL(request.url);
    if (request.method === 'GET' && pathname === METADATA_PATH) {
      return Response.json({ resource, authorization_servers: [config.issuer], scopes_supported: ['openid'], bearer_methods_supported: ['header'] });
    }
    if (pathname !== '/mcp') return new Response(null, { status: 404 });
    const auth = await gate(request);
    return auth instanceof Response ? auth : mcp.fetch(request, { authInfo: auth });
  };
}
