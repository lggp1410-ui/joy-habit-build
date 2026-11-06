const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const TABLE_ID = 'tblNPJDonQwlhTADO';

function normalizeCategory(name: string): string {
  return name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, '-');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

  try {
    const apiKey = Deno.env.get('AIRTABLE_API_KEY');
    const baseId = Deno.env.get('AIRTABLE_BASE_ID');
    if (!apiKey || !baseId) return json({ error: 'Airtable not configured' }, 500);

    const records: any[] = [];
    let offset: string | undefined;
    do {
      const url = new URL(`https://api.airtable.com/v0/${baseId}/${TABLE_ID}`);
      url.searchParams.set('pageSize', '100');
      if (offset) url.searchParams.set('offset', offset);
      const res = await fetch(url, { headers: { Authorization: `Bearer ${apiKey}` } });
      if (!res.ok) {
        const text = await res.text();
        console.error(`Airtable error [${res.status}]: ${text}`);
        return json({ error: 'Airtable request failed', status: res.status, details: text }, res.status);
      }
      const data = await res.json();
      records.push(...(data.records || []));
      offset = data.offset;
    } while (offset);

    const map: Record<string, { name: string; icons: { url: string; filename: string }[] }> = {};
    for (const r of records) {
      const f = r.fields || {};
      const cat = normalizeCategory(String(f['Notes'] || f['Name'] || f['Category'] || 'Other'));
      const atts = f['Anexos'] || f['Attachments'] || [];
      if (!map[cat]) map[cat] = { name: cat, icons: [] };
      for (const a of atts) {
        if (!a?.url || !a?.filename) continue;
        const url = a.thumbnails?.large?.url || a.url;
        map[cat].icons.push({ url, filename: a.filename });
      }
    }

    return json({ categories: Object.values(map).filter((c) => c.icons.length > 0) });
  } catch (e) {
    console.error(e);
    return json({ error: e instanceof Error ? e.message : 'Unknown error' }, 500);
  }
});
