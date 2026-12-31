#!/usr/bin/env bash
# Claude用プラグインの配布用zipを、dist/sample-mcp-claude-plugin-<版>.zip に作る。接続先のURLは環境変数 MCP_URL で渡す（リポジトリには書かない）
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ ! "${MCP_URL:-}" =~ ^https://[^/[:space:]]+/mcp$ ]]; then
  echo "MCP_URL に、https:// で始まり /mcp で終わる接続先のURLを指定してください" >&2
  exit 1
fi

version=$(node -p "require('./plugins/claude/.claude-plugin/plugin.json').version")
zip="sample-mcp-claude-plugin-$version.zip"

rm -rf dist/sample-mcp dist/sample-mcp*.zip
mkdir -p dist
cp -R plugins/claude dist/sample-mcp
node -e 'console.log(JSON.stringify({ mcpServers: { "sample-mcp": { type: "http", url: process.env.MCP_URL } } }, null, 2))' > dist/sample-mcp/.mcp.json
(cd dist/sample-mcp && zip -qrX "../$zip" . -x '*.DS_Store')
echo "dist/$zip を作りました"
