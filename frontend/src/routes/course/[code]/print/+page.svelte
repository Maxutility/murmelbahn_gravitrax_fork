<script lang="ts">
  import { page } from '$app/state';
  import PrintSheet from '$lib/components/PrintSheet.svelte';
  import { t } from '$lib/i18n/messages';
  import type { Lang } from '$lib/i18n/lang';
  import { localPieceName } from '$lib/scene/names';

  let { data } = $props();
  const lang = $derived((page.data.lang as Lang | undefined) ?? 'en');
  const m = $derived(t(lang));
  const sections = $derived(
    data.sections.map((s) => ({
      title: s.title,
      rows: s.rows.map((r) => ({ label: localPieceName(r.label, lang), count: r.count }))
    }))
  );
</script>

<PrintSheet
  title={data.title}
  spec={[
    { label: m.course.code, value: data.code, mono: true },
    { label: m.course.edition, value: data.version }
  ]}
  backHref={`/course/${data.code}`}
  backLabel={m.print.back}
  {sections}
  scene={data.scene}
/>
