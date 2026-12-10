import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { decodeParams } from '$lib/generator';
import { generatorEnabled } from '$lib/server/flags';
import { t } from '$lib/i18n/messages';

// Like the generator page, the server only reads the link. The course is
// generated again in the browser from the same parameters and seed, so it
// comes out the same as on the page the link was taken from.
export const load: PageServerLoad = async ({ url, locals }) => {
  if (!generatorEnabled()) throw error(404, 'Not found');
  const m = t(locals.lang);
  const raw = url.searchParams.get('p');
  const params = raw ? decodeParams(raw) : null;
  if (!raw || !params || params.seed === undefined) throw error(400, m.generate.badLink);
  const n = Number(url.searchParams.get('s') ?? '1');
  const suggestion = Number.isInteger(n) && n >= 1 ? n : 1;
  const title = m.generate.suggestion(suggestion);
  return {
    p: raw,
    params,
    suggestion,
    seo: { title: m.print.generatedTitle(title), description: m.print.generatedDescription }
  };
};
