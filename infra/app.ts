import * as cdk from 'aws-cdk-lib';
import { McpServer } from './mcp-server.js';

const app = new cdk.App();

// 検証用（sandbox）は消すと何も残らない。本番用（production）は、スタックを消しても利用者の情報が残る
const stage = app.node.tryGetContext('stage') ?? 'sandbox';
if (stage !== 'sandbox' && stage !== 'production') throw new Error(`stageはsandboxかproductionを指定する: ${stage}`);

const stack = new cdk.Stack(app, `mcp-plugin-${stage}`);
new McpServer(stack, 'McpServer', {
  clientUrls: ['https://claude.ai/oauth/mcp-oauth-client-metadata', 'https://claude.ai/oauth/claude-code-client-metadata'],
  removalPolicy: stage === 'sandbox' ? cdk.RemovalPolicy.DESTROY : cdk.RemovalPolicy.RETAIN,
});
