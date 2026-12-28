// Cloudflare played in memory for the demo: an IP list, as BanviewR uses it. Nothing leaves the machine.
type Item = { id: string; ip: string; comment?: string };

export function playCloudflare() {
  const real = globalThis.fetch;
  const list = { id: 'demo-list', name: 'banviewr', kind: 'ip' };
  let items: Item[] = [];
  let next = 1;
  const change = (method: string, body: string) => {
    const sent = JSON.parse(body);
    if (method === 'POST') items.push(...(sent as Omit<Item, 'id'>[]).map((i) => ({ ...i, id: String(next++) })));
    else {
      const gone = new Set((sent.items as Item[]).map((i) => i.id));
      items = items.filter((i) => !gone.has(i.id));
    }
    return { operation_id: 'demo' };
  };
  const answer = (path: string, method: string, body: string) => {
    if (path.includes('/bulk_operations/')) return { status: 'completed' };
    if (path.endsWith('/items')) return method === 'GET' ? items : change(method, body);
    return method === 'GET' ? [list] : list;
  };
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname !== 'api.cloudflare.com') return real(input, init);
    const result = answer(url.pathname, init?.method ?? 'GET', typeof init?.body === 'string' ? init.body : '');
    return Response.json({ success: true, result });
  };
}
