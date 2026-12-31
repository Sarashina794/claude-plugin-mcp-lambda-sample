import * as cdk from 'aws-cdk-lib';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import type * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import { Construct } from 'constructs';
import { fileURLToPath } from 'node:url';

export interface McpServerProps {
  /** つなぐアプリのURL。 */
  clientUrls: string[];
  /** EC2やRDSにつなぐときだけ渡す。 */
  vpc?: ec2.IVpc;
  removalPolicy: cdk.RemovalPolicy;
}

/** Cognitoと、関数URL付きのMCPサーバーをまとめて作る。 */
export class McpServer extends Construct {
  readonly url: string;

  constructor(scope: Construct, id: string, props: McpServerProps) {
    super(scope, id);
    const stack = cdk.Stack.of(this);

    const pool = new cognito.UserPool(this, 'Users', {
      featurePlan: cognito.FeaturePlan.ESSENTIALS,
      selfSignUpEnabled: false,
      signInAliases: { username: true, email: true },
      mfa: cognito.Mfa.OFF,
      removalPolicy: props.removalPolicy,
    });
    pool.addDomain('Login', {
      cognitoDomain: { domainPrefix: `mcp-${cdk.Names.uniqueResourceName(this, { maxLength: 30, separator: '-' }).toLowerCase()}-${stack.account}` },
      managedLoginVersion: cognito.ManagedLoginVersion.NEWER_MANAGED_LOGIN,
    });
    for (const groupName of ['viewer', 'orders', 'editor']) pool.addGroup(groupName, { groupName });

    const paramName = `/${stack.stackName}/mcp/base-url`;
    const fn = new NodejsFunction(this, 'Fn', {
      entry: fileURLToPath(new URL('../app/handler.ts', import.meta.url)),
      runtime: lambda.Runtime.NODEJS_24_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 1024,
      timeout: cdk.Duration.seconds(240),
      reservedConcurrentExecutions: 20,
      vpc: props.vpc,
      environment: { ISSUER: pool.userPoolProviderUrl, BASE_URL_PARAM: paramName },
      logGroup: new logs.LogGroup(this, 'Logs', { retention: logs.RetentionDays.ONE_WEEK, removalPolicy: cdk.RemovalPolicy.DESTROY }),
    });
    const fnUrl = fn.addFunctionUrl({ authType: lambda.FunctionUrlAuthType.NONE });
    new ssm.StringParameter(this, 'BaseUrl', { parameterName: paramName, stringValue: fnUrl.url });
    fn.addToRolePolicy(new cdk.aws_iam.PolicyStatement({
      actions: ['ssm:GetParameter'],
      resources: [stack.formatArn({ service: 'ssm', resource: 'parameter', resourceName: paramName.slice(1) })],
    }));

    // 関数URLは末尾が「/」なので、つなぐと https://…on.aws/mcp になる
    this.url = `${fnUrl.url}mcp`;
    new cognito.CfnUserPoolResourceServer(this, 'Resource', { userPoolId: pool.userPoolId, identifier: this.url, name: 'mcp' });

    const client = new cognito.CfnUserPoolClient(this, 'Client', {
      userPoolId: pool.userPoolId,
      generateSecret: false,
      allowedOAuthFlowsUserPoolClient: true,
      allowedOAuthFlows: ['code'],
      allowedOAuthScopes: ['openid'],
      callbackUrLs: ['https://claude.ai/api/mcp/auth_callback'],
      supportedIdentityProviders: ['COGNITO'],
      accessTokenValidity: 1,
      refreshTokenValidity: 30,
      tokenValidityUnits: { accessToken: 'hours', refreshToken: 'days' },
    });
    new cognito.CfnManagedLoginBranding(this, 'Branding', { userPoolId: pool.userPoolId, clientId: client.ref, useCognitoProvidedValues: true });
    new cognito.CfnCIMDPolicy(this, 'Clients', { userPoolId: pool.userPoolId, clientId: client.ref, policyName: 'mcp-clients', urlPatterns: props.clientUrls });

    new cdk.CfnOutput(this, 'McpUrl', { value: this.url });
    new cdk.CfnOutput(this, 'UserPoolId', { value: pool.userPoolId });
  }
}
