<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import PrintSheet from '$lib/components/PrintSheet.svelte';
  import { partLabel } from '$lib/inventory';
  import { requestCourses, type GenerateFailure, type Suggestion } from '$lib/generator';
  import type { SceneResponse } from '$lib/scene/types';
  import { t } from '$lib/i18n/messages';
  import type { Lang } from '$lib/i18n/lang';

  let { data } = $props();
  const lang = $derived((page.data.lang as Lang | undefined) ?? 'en');
  const m = $derived(t(lang));

  let course = $state<Suggestion | null>(null);
  let failure = $state<GenerateFailure | null>(null);
  let missing = $state(false);

  const title = $derived(m.generate.suggestion(data.suggestion));
  const scene = $derived<SceneResponse | null>(
    course ? { code: course.code, title, scene: course.scene, marbles: course.marbles } : null
  );
  const sections = $derived(
    course
      ? [
          {
            title: '',
            rows: Object.entries(course.parts)
              .filter(([, n]) => n > 0)
              .map(([part, count]) => ({ label: partLabel(part, lang), count }))
              .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
          }
        ]
      : []
  );
  const big = $derived(data.params.size === 'xl' || data.params.size === 'xxl');
  const waiting = $derived(
    failure
      ? failure.error === 'busy' || failure.error === 'rate_limited'
        ? m.generate.busy
        : m.generate.failed
      : missing
        ? m.generate.noCourse
        : course
          ? null
          : big
            ? m.generate.workingBig
            : m.generate.working
  );

  onMount(() => {
    requestCourses(data.params).then((outcome) => {
      if ('failure' in outcome) {
        failure = outcome.failure;
        return;
      }
      const found = outcome.result.courses[data.suggestion - 1];
      if (found) course = found;
      else missing = true;
    });
  });
</script>

<PrintSheet
  {title}
  spec={[{ label: m.generate.size, value: m.generate.sizes[data.params.size ?? 'medium'][0] }]}
  backHref={`/generate?p=${data.p}`}
  backLabel={m.print.backGenerate}
  {sections}
  {scene}
  {waiting}
/>
