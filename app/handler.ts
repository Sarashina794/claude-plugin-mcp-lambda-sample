import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import type { LambdaFunctionURLEvent, LambdaFunctionURLResult } from 'aws-lambda';
import { createRemoteJWKSet } from 'jose';
import { createApp } from './app.js';

const issuer = process.env.ISSUER!;
let app: Promise<ReturnType<typeof createApp>> | undefined;

/** 関数URLは作成後に決まるので、起動時に1回だけSSMから読む。 */
async function init() {
  const { Parameter } = await new SSMClient().send(new GetParameterCommand({ Name: process.env.BASE_URL_PARAM! }));
  const key = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));
  return createApp({ baseUrl: Parameter!.Value!.replace(/\/$/, ''), issuer, key });
}

export async function handler(event: LambdaFunctionURLEvent): Promise<LambdaFunctionURLResult> {
  app ??= init().catch((error) => { app = undefined; throw error; });
  const { method, path } = event.requestContext.http;
  const body = event.body && event.isBase64Encoded ? Buffer.from(event.body, 'base64') : event.body;
  const url = new URL(`https://${event.requestContext.domainName}${path}?${event.rawQueryString}`);
  const headers = event.headers as Record<string, string>;
  const response = await (await app)(new Request(url, { method, headers, body: method === 'GET' || method === 'HEAD' ? undefined : body }));
  return { statusCode: response.status, headers: Object.fromEntries(response.headers.entries()), body: await response.text() };
}
