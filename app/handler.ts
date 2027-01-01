import type { LambdaFunctionURLEvent, LambdaFunctionURLResult } from 'aws-lambda';
import { createRemoteJWKSet } from 'jose';
import { createApp } from './app.js';

const issuer = process.env.ISSUER!;
const key = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));

export async function handler(event: LambdaFunctionURLEvent): Promise<LambdaFunctionURLResult> {
  // 自分のURLは、AWSが入れるdomainNameから組み立てる。利用者が書けるヘッダーは使わない
  const baseUrl = `https://${event.requestContext.domainName}`;
  const { method, path } = event.requestContext.http;
  const body = event.body && event.isBase64Encoded ? Buffer.from(event.body, 'base64') : event.body;
  const url = new URL(`${baseUrl}${path}?${event.rawQueryString}`);
  const headers = event.headers as Record<string, string>;
  const response = await createApp({ baseUrl, issuer, key })(new Request(url, { method, headers, body: method === 'GET' || method === 'HEAD' ? undefined : body }));
  return { statusCode: response.status, headers: Object.fromEntries(response.headers.entries()), body: await response.text() };
}
