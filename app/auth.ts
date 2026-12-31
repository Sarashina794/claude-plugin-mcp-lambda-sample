import { OAuthError, OAuthErrorCode, type AuthInfo, type OAuthTokenVerifier } from '@modelcontextprotocol/server';
import { jwtVerify, type JWTVerifyGetKey } from 'jose';

/** Cognitoのアクセストークンを確認する。署名・発行元・宛先・期限・種類のどれかが違えば401になる。 */
export function cognitoVerifier(issuer: string, audience: string, key: JWTVerifyGetKey): OAuthTokenVerifier {
  return {
    async verifyAccessToken(token): Promise<AuthInfo> {
      try {
        const { payload } = await jwtVerify(token, key, { issuer, audience, algorithms: ['RS256'], requiredClaims: ['exp', 'sub'] });
        if (payload.token_use !== 'access') throw new Error('not an access token');
        return {
          token,
          clientId: String(payload.client_id),
          scopes: String(payload.scope ?? '').split(' '),
          expiresAt: payload.exp,
          extra: { sub: payload.sub, username: payload.username, groups: payload['cognito:groups'] ?? [] },
        };
      } catch {
        throw new OAuthError(OAuthErrorCode.InvalidToken, 'トークンが無効です');
      }
    },
  };
}
