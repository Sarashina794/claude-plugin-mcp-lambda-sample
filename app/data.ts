// サンプルデータ。実際の商品・注文とは関係ない
export const products = [
  { code: 'P-001', name: '防水ワークジャケット', price: 6800 },
  { code: 'P-002', name: '軽量ワークパンツ', price: 4200 },
  { code: 'P-003', name: '安全スニーカー', price: 7900 },
];
export const stocks: Record<string, number> = { 'P-001': 24, 'P-002': 0, 'P-003': 7 };
export const orders = [
  { id: 'A-001', status: '出荷待ち', items: [{ code: 'P-001', quantity: 2 }] },
  { id: 'A-002', status: '出荷済み', items: [{ code: 'P-003', quantity: 1 }] },
];
