import * as cdk from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';

// GitHub Actionsが、鍵を保存せずにデプロイするためのロール。最初に1回だけ、手元から作る
const app = new cdk.App();

// 例：repo:owner@123/name@456:ref:refs/heads/main（調べ方は仕様書の13.3）
const subject = app.node.tryGetContext('subject') ?? '';
if (!/^repo:[^*?]+:ref:refs\/heads\/main$/.test(subject)) throw new Error('-c subject=repo:…:ref:refs/heads/main を指定する');

const stack = new cdk.Stack(app, 'mcp-plugin-github');
const host = 'token.actions.githubusercontent.com';
const role = new iam.Role(stack, 'DeployRole', {
  // 認証の連携（OIDCプロバイダー）はアカウントに1つだけなので、すでにあるものを使う
  assumedBy: new iam.WebIdentityPrincipal(stack.formatArn({ service: 'iam', region: '', resource: 'oidc-provider', resourceName: host }), {
    StringEquals: { [`${host}:aud`]: 'sts.amazonaws.com', [`${host}:sub`]: subject },
  }),
  maxSessionDuration: cdk.Duration.hours(1),
});
// 自分では何も変更できず、CDKが用意したロールを借りることだけできる
role.addToPolicy(new iam.PolicyStatement({
  actions: ['sts:AssumeRole'],
  resources: ['deploy', 'file-publishing', 'lookup'].map((name) =>
    `arn:${cdk.Aws.PARTITION}:iam::${cdk.Aws.ACCOUNT_ID}:role/cdk-${cdk.DefaultStackSynthesizer.DEFAULT_QUALIFIER}-${name}-role-${cdk.Aws.ACCOUNT_ID}-${cdk.Aws.REGION}`),
}));
new cdk.CfnOutput(stack, 'DeployRoleArn', { value: role.roleArn });
