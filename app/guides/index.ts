// スキルの手順書の一覧。本文はテーマごとのファイルにあり、直してデプロイすればプラグインを配り直さなくても全員に届く。
import common from './common.js';
import orderCheck from './order-check.js';
import stockCheck from './stock-check.js';

/** これより古いスキルを使っている人に、入れ直しを案内する。スキル側の書き方を変えて配り直したときだけ上げる。 */
export const MIN_SKILL_VERSION = '0.2.0';

export const TOPICS = ['common', 'stock-check', 'order-check'] as const;
type Topic = (typeof TOPICS)[number];
// 共通ルールは毎回付ける。呼び出しが1回で済む
const guides: Record<Topic, string> = {
  common,
  'stock-check': `${stockCheck}\n\n${common}`,
  'order-check': `${orderCheck}\n\n${common}`,
};

function isOlder(version: string, than: string): boolean {
  const [a, b] = [version, than].map((v) => v.split('.').map(Number));
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

export function getGuide(topic: Topic, skillVersion?: string) {
  const outdated = skillVersion !== undefined && isOlder(skillVersion, MIN_SKILL_VERSION);
  return {
    guide: guides[topic],
    ...(outdated && { notice: `お使いのプラグイン（${skillVersion}）は古くなっています。管理者から最新のプラグインを受け取り、入れ直してください。` }),
  };
}
