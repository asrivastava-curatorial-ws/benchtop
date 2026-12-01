/**
 * MorphoSource: Duke University's repository of 3D scans of museum specimens — CT
 * series, meshes and photogrammetry from biology, palaeontology and anthropology.
 * API: https://www.morphosource.org/api (searching needs no key).  Downloads need a free
 * MorphoSource account and the use agreement on each record, so they open on the site.
 */
export const source = {
  id: 'morphosource',
  name: 'MorphoSource',
  about: '3D scans of natural-history and anthropology specimens (meshes, CT and photogrammetry) from museums worldwide.',
  homepage: 'https://www.morphosource.org',
  terms: 'https://www.morphosource.org/terms',
  types: ['model'],
  hosts: ['www.morphosource.org'],
  settings: { api: 'https://www.morphosource.org/api', site: 'https://www.morphosource.org' },
  keys: [],
};

const first = (v) => (Array.isArray(v) ? v[0] : v) ?? '';

export async function search(q, ctx) {
  const reply = await ctx.get(`${ctx.setting('api')}/media`, {
    query: { q: q.text, page: q.page, per_page: Math.min(q.pageSize, 24), 'f[media_type][]': 'Mesh' },
    cache: 600,
  });
  const r = reply.response || {};
  const items = (r.media || []).map((m) => {
    const id = first(m.id);
    const thumb = first(m.file_thumbnail_url);
    const open = first(m.visibility) === 'open';
    const terms = [
      first(m.morphosource_use_agreement_type),
      first(m.permits_commercial_use) ? `commercial use: ${first(m.permits_commercial_use)}` : '',
      first(m.permits_3d_use) ? `3D use: ${first(m.permits_3d_use)}` : '',
    ].filter(Boolean);
    return {
      id,
      type: 'model',
      title: ctx.clip(first(m.title) || first(m.physical_object_title) || 'Specimen', 160),
      creator: first(m.creator) || first(m.data_depositor) || first(m.physical_object_organization),
      page: `${ctx.setting('site')}/concern/media/${id}`,
      thumb: thumb ? `${ctx.setting('site')}${thumb}` : '',
      description: ctx.text(
        `${first(m.physical_object_taxonomy_name)} ${first(m.part)} — ${first(m.short_description) || first(m.description)} (${first(m.modality)}; ${open ? 'open download with an account' : 'download on request'}). ${terms.join('; ')}`,
        900,
      ),
      date: String(first(m.date_uploaded)).slice(0, 10),
      licence: first(m.license) || 'See the record',
      licenceNote: 'MorphoSource records carry their own use agreements; read the terms on the record before downloading.',
      size: first(m.file_size) || undefined,
      formats: [first(m.file_name).split('.').pop()].filter(Boolean),
      tags: [first(m.physical_object_taxonomy_name), first(m.media_type), first(m.modality)].filter(Boolean),
      extra: {},
    };
  });
  return { items, more: !!r.pages?.next_page, total: r.pages?.total_count };
}

export async function files(item) {
  throw new Error(`MorphoSource downloads need a free account and acceptance of each record's terms. Open ${item.page} to download.`);
}
