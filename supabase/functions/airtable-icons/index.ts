import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { canonicalCategory, ICON_CATEGORY_ORDER } from '../_shared/iconCategories.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
    if (!supabaseUrl || !supabaseAnonKey) {
      return json({ error: 'Backend environment is not configured' }, 500);
    }

    const supabase = createClient(supabaseUrl, supabaseAnonKey);
    const { data: icons, error: dbError } = await supabase
      .from('icons')
      .select('category, filename, storage_path')
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true });

    if (dbError) {
      console.error('Failed to read stored icons:', dbError);
      return json({ error: 'Failed to read stored icons', details: dbError.message }, 500);
    }

    const categoryMap = new Map<string, { name: string; icons: { url: string; filename: string }[] }>();
    const seen = new Set<string>();

    for (const icon of icons ?? []) {
      const category = canonicalCategory(icon.category);
      if (!category || !icon.filename || !icon.storage_path) continue;

      const key = `${category}/${icon.filename}`;
      if (seen.has(key)) continue;
      seen.add(key);

      if (!categoryMap.has(category)) categoryMap.set(category, { name: category, icons: [] });
      const { data: urlData } = supabase.storage.from('icons').getPublicUrl(icon.storage_path);
      categoryMap.get(category)!.icons.push({ url: urlData.publicUrl, filename: icon.filename });
    }

    const categories = ICON_CATEGORY_ORDER
      .filter((category) => categoryMap.has(category))
      .map((category) => categoryMap.get(category)!);

    return json({ categories });
  } catch (error) {
    console.error('Unexpected icon library error:', error);
    return json({ error: error instanceof Error ? error.message : 'Unknown error' }, 500);
  }
});
