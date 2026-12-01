/**
 * What OpenCut asks of its own server, answered here: sound search (a Freesound proxy that
 * needs the internet and a key) gives no results, so the rest of the editor carries on.
 */
const network = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (/(^|\/)api\/sounds\/search/.test(url)) return new Response(JSON.stringify({ results: [], count: 0, next: null, previous: null }), { headers: { 'Content-Type': 'application/json' } });
  if (/(^|\/)api\//.test(url) && !/^[a-z]+:\/\//i.test(url)) return new Response(JSON.stringify({ error: 'Not available in the offline build.' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  return network(input, init);
};
