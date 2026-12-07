// 넥슨 Open API 중계 (Cloudflare Pages Functions)
// 브라우저 → /api/nexon/<경로>?<조건> → https://open.api.nexon.com/maplestory/v1/<경로>?<조건>
// API 키는 요청 헤더로 받아서 그대로 넘기기만 하고, 어디에도 저장하지 않아요.

const ALLOWED = new Set([
  'character/list',
  'id',
  'character/basic',
  'character/symbol-equipment',
  'character/item-equipment',
  'scheduler/character-state'
]);

export async function onRequestGet({ request, params }) {
  const key = request.headers.get('x-nxopen-api-key');
  if (!key) return json({ error: { name: 'NO_KEY', message: 'API 키가 없어요' } }, 400);

  const path = [].concat(params.path || []).join('/');
  if (!ALLOWED.has(path)) return json({ error: { name: 'NOT_ALLOWED', message: '허용되지 않은 경로예요' } }, 404);

  const url = new URL(request.url);
  const target = `https://open.api.nexon.com/maplestory/v1/${path}${url.search}`;
  try {
    const res = await fetch(target, { headers: { 'x-nxopen-api-key': key, accept: 'application/json' } });
    const body = await res.text();
    return new Response(body, { status: res.status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
  } catch (e) {
    return json({ error: { name: 'UPSTREAM', message: '넥슨 API에 연결하지 못했어요' } }, 502);
  }
}

function json(obj, status) {
  return new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}
