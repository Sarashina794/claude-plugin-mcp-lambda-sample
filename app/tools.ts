import { McpServer, type AuthInfo } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { orders, products, stocks } from './data.js';
import { getGuide, TOPICS } from './guides/index.js';

const EVERYONE = ['viewer', 'orders', 'editor'];
const ORDERS = ['orders', 'editor'];

/** リクエストごとに、その利用者が使えるツールだけを登録したサーバーを作る。 */
export function buildServer(auth?: AuthInfo): McpServer {
  const server = new McpServer({ name: 'sample-mcp', version: '0.1.0' }, { capabilities: { tools: { listChanged: false } } });
  const groups = (auth?.extra?.groups ?? []) as string[];

  function readTool<T extends z.ZodRawShape>(
    name: string, allowed: string[], title: string, description: string, input: T,
    run: (args: z.infer<z.ZodObject<T>>) => unknown,
  ) {
    if (!allowed.some((group) => groups.includes(group))) return;
    const config = { title, description, inputSchema: z.object(input), annotations: { readOnlyHint: true, openWorldHint: false } };
    server.registerTool(name, config, async (args) => {
      const started = Date.now();
      let result = 'error';
      try {
        const value = await run(args as z.infer<z.ZodObject<T>>);
        result = 'ok';
        return { content: [{ type: 'text' as const, text: JSON.stringify(value) }] };
      } finally {
        // 監査ログ。引数・結果・トークンは書かない
        console.log(JSON.stringify({ audit: true, sub: auth?.extra?.sub, client: auth?.clientId, tool: name, result, ms: Date.now() - started }));
      }
    });
  }

  readTool('whoami', EVERYONE, 'ログイン中の利用者を確認', 'ログイン中の利用者名と、所属グループを返す。', {},
    () => ({ user: auth?.extra?.username, groups }));

  readTool('get_guide', EVERYONE, '最新の手順を読む', '在庫確認や注文確認の、最新の手順と結果の読み方を返す。ほかのツールを使う前に呼ぶ。noticeがあれば利用者に伝える。',
    {
      topic: z.enum(TOPICS).describe('stock-check=在庫確認、order-check=注文確認、common=それ以外'),
      skill_version: z.string().regex(/^\d+\.\d+\.\d+$/).optional().describe('スキルに書かれた版。スキルから呼ぶときだけ渡す'),
    },
    ({ topic, skill_version }) => getGuide(topic, skill_version));

  readTool('search_products', EVERYONE, '商品を検索', '商品名か商品コードに、キーワードを含む商品を返す。',
    { keyword: z.string().min(1).describe('商品名か商品コードの一部') },
    ({ keyword }) => products.filter((p) => `${p.code} ${p.name}`.toLowerCase().includes(keyword.toLowerCase())));

  readTool('get_stocks', EVERYONE, '在庫を調べる', '商品コードごとの在庫数を返す。存在しない商品コードはnullになる。',
    { codes: z.array(z.string()).min(1).max(50).describe('商品コード。例: P-001') },
    ({ codes }) => codes.map((code) => ({ code, stock: Object.hasOwn(stocks, code) ? stocks[code] : null })));

  readTool('list_orders', ORDERS, '注文の一覧を見る', '注文番号、出荷状況、商品コードと数量の一覧を返す。', {}, () => orders);

  readTool('build_report', EVERYONE, '集計レポートを作る', '在庫の集計レポートを作る。完了まで約60秒かかる。',
    { seconds: z.number().int().min(1).max(200).default(60).describe('処理にかける秒数（動作確認用）') },
    async ({ seconds }) => {
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
      return { products: products.length, outOfStock: products.filter((p) => stocks[p.code] === 0).map((p) => p.code) };
    });

  return server;
}
