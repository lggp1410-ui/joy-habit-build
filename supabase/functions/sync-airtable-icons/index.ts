import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { canonicalCategory, sanitizePath } from '../_shared/iconCategories.ts';

const TABLE_ID = 'tblNPJDonQwlhTADO';

function getEnvValue(name: string): string | null {
  const value = Deno.env.get(name)?.trim();
  if (!value) return null;
  return value.replace(/^['"]|['"]$/g, '');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });

  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  try {
    const apiKey = getEnvValue('AIRTABLE_API_KEY');
    const baseId = getEnvValue('AIRTABLE_BASE_ID');
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

    if (!apiKey || !baseId) return json({ error: 'Airtable credentials not configured' }, 500);
    if (!supabaseUrl || !supabaseServiceKey) return json({ error: 'Backend environment is not configured' }, 500);

    const supabase = createClient(supabaseUrl, supabaseServiceKey);
    const records: any[] = [];
    let offset: string | undefined;

    // Use the order of the table's first view (the user's custom drag order).
    let viewId: string | undefined;
    try {
      const metaRes = await fetch(`https://api.airtable.com/v0/meta/bases/${baseId}/tables`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (metaRes.ok) {
        const meta = await metaRes.json();
        viewId = meta.tables?.find((t: any) => t.id === TABLE_ID)?.views?.[0]?.id;
      } else {
        console.warn(`Airtable metadata unavailable [${metaRes.status}]: ${await metaRes.text()}`);
      }
    } catch (e) {
      console.warn('Airtable metadata error:', e);
    }

    do {
      const url = new URL(`https://api.airtable.com/v0/${baseId}/${TABLE_ID}`);
      url.searchParams.set('pageSize', '100');
      if (offset) url.searchParams.set('offset', offset);
      if (viewId) url.searchParams.set('view', viewId);

      const response = await fetch(url, { headers: { Authorization: `Bearer ${apiKey}` } });
      if (!response.ok) {
        const details = await response.text();
        console.error(`Airtable error [${response.status}]: ${details}`);
        return json({ error: 'Airtable request failed', status: response.status, details }, response.status);
      }

      const data = await response.json();
      records.push(...(data.records ?? []));
      offset = data.offset;
    } while (offset);

    type DesiredIcon = { category: string; filename: string; sourceUrl: string; contentType: string; sortOrder: number };
    const desiredIcons: DesiredIcon[] = [];
    const desiredKeys = new Set<string>();
    const ignoredCategories = new Set<string>();
    let duplicates = 0;

    for (const record of records) {
      const fields = record.fields ?? {};
      const rawCategory = String(fields['Notes'] || fields['Name'] || fields['Category'] || '');
      const category = canonicalCategory(rawCategory);
      if (!category) {
        if (rawCategory) ignoredCategories.add(rawCategory);
        continue;
      }

      const attachments = fields['Anexos'] || fields['Attachments'] || [];
      for (const attachment of attachments) {
        if (!attachment?.url || !attachment?.filename) continue;
        const filename = sanitizePath(String(attachment.filename));
        if (!filename) continue;
        const key = `${category}/${filename}`;
        if (desiredKeys.has(key)) {
          duplicates++;
          continue;
        }
        desiredKeys.add(key);
        desiredIcons.push({
          category,
          filename,
          sourceUrl: attachment.url,
          contentType: attachment.type || 'image/png',
          sortOrder: desiredIcons.length,
        });
      }
    }

    if (desiredIcons.length === 0) {
      return json({ error: 'No icons from the configured categories were found in Airtable' }, 422);
    }

    const { data: existingIcons, error: existingError } = await supabase
      .from('icons')
      .select('id, category, filename, storage_path, sort_order');
    if (existingError) {
      console.error('Failed to read existing icons:', existingError);
      return json({ error: 'Failed to read existing icons', details: existingError.message }, 500);
    }

    const existingByKey = new Map<string, any>();
    const duplicateExistingIds = new Set<string>();
    for (const icon of existingIcons ?? []) {
      const key = `${icon.category}/${icon.filename}`;
      if (existingByKey.has(key)) duplicateExistingIds.add(icon.id);
      else existingByKey.set(key, icon);
    }

    let uploaded = 0;
    let skipped = 0;
    let errors = 0;
    let reordered = 0;

    let nextIndex = 0;
    const syncNextIcon = async () => {
      while (nextIndex < desiredIcons.length) {
        const icon = desiredIcons[nextIndex++];
        const key = `${icon.category}/${icon.filename}`;
        const existing = existingByKey.get(key);
        if (existing) {
          if (existing.sort_order !== icon.sortOrder) {
            const { error: orderError } = await supabase.from('icons').update({ sort_order: icon.sortOrder }).eq('id', existing.id);
            if (orderError) { console.error('Icon order update failed:', key, orderError); errors++; }
            else reordered++;
          }
          skipped++;
          continue;
        }

        try {
          const imageResponse = await fetch(icon.sourceUrl);
          if (!imageResponse.ok) {
            console.error(`Icon download failed [${imageResponse.status}]: ${key}`);
            errors++;
            continue;
          }

          const storagePath = key;
          const { error: uploadError } = await supabase.storage
            .from('icons')
            .upload(storagePath, await imageResponse.blob(), {
              contentType: icon.contentType,
              upsert: true,
            });

          if (uploadError) {
            console.error('Icon upload failed:', storagePath, uploadError);
            errors++;
            continue;
          }

          const { error: insertError } = await supabase.from('icons').insert({
            category: icon.category,
            filename: icon.filename,
            storage_path: storagePath,
            sort_order: icon.sortOrder,
          });

          if (insertError) {
            console.error('Icon metadata insert failed:', storagePath, insertError);
            errors++;
            continue;
          }

          uploaded++;
        } catch (error) {
          console.error('Unexpected icon sync error:', key, error);
          errors++;
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(8, desiredIcons.length) }, () => syncNextIcon()),
    );

    const staleIds = (existingIcons ?? [])
      .filter((icon) => duplicateExistingIds.has(icon.id) || !desiredKeys.has(`${icon.category}/${icon.filename}`))
      .map((icon) => icon.id);

    for (let index = 0; index < staleIds.length; index += 100) {
      const batch = staleIds.slice(index, index + 100);
      const { error: deleteError } = await supabase.from('icons').delete().in('id', batch);
      if (deleteError) {
        console.error('Failed to remove stale icon metadata:', deleteError);
        return json({ error: 'Failed to remove stale icon metadata', details: deleteError.message }, 500);
      }
    }

    const categoryCounts = desiredIcons.reduce<Record<string, number>>((counts, icon) => {
      counts[icon.category] = (counts[icon.category] ?? 0) + 1;
      return counts;
    }, {});

    return json({
      success: true,
      orderedByView: Boolean(viewId),
      stats: {
        airtableRecords: records.length,
        totalIcons: desiredIcons.length,
        uploaded,
        skipped,
        reordered,
        removed: staleIds.length,
        duplicates,
        errors,
        ignoredCategories: [...ignoredCategories],
      },
      categories: categoryCounts,
    });
  } catch (error) {
    console.error('Unexpected Airtable sync error:', error);
    return json({ error: error instanceof Error ? error.message : 'Unknown error' }, 500);
  }
});
