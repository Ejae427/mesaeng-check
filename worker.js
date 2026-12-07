// 메생 체크 - Cloudflare Workers 진입점
// /api/nexon/... 요청은 넥슨 Open API로 중계하고, 나머지는 public 폴더의 화면 파일을 보여줘요.
// API 키는 요청 헤더로 받아 그대로 넘기기만 하고, 어디에도 저장하지 않아요.

const ALLOWED = new Set([
  'character/list',
  'id',
  'character/basic',
  'character/symbol-equipment',
  'character/item-equipment',
  'character/stat',
  'scheduler/character-state'
]);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/nexon/')) return proxy(request, url);
    return env.ASSETS.fetch(request);
  }
};

async function proxy(request, url) {
  if (request.method !== 'GET') return json({ error: { name: 'METHOD', message: 'GET만 돼요' } }, 405);
  const key = request.headers.get('x-nxopen-api-key');
  if (!key) return json({ error: { name: 'NO_KEY', message: 'API 키가 없어요' } }, 400);
  const path = url.pathname.slice('/api/nexon/'.length).replace(/\/+$/, '');
  if (!ALLOWED.has(path)) return json({ error: { name: 'NOT_ALLOWED', message: '허용되지 않은 경로예요' } }, 404);
  try {
    const res = await fetch(`https://open.api.nexon.com/maplestory/v1/${path}${url.search}`, {
      headers: { 'x-nxopen-api-key': key, accept: 'application/json' }
    });
    return new Response(await res.text(), {
      status: res.status,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
    });
  } catch (e) {
    return json({ error: { name: 'UPSTREAM', message: '넥슨 API에 연결하지 못했어요' } }, 502);
  }
}

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });
}
