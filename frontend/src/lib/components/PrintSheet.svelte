<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { replaceState } from '$app/navigation';
  import { t } from '$lib/i18n/messages';
  import type { Lang } from '$lib/i18n/lang';
  import type { BomSection } from '$lib/bom';
  import { STEP_SIZES, autoStepSize, buildSteps, parseStepSize } from '$lib/scene/steps';
  import type { SceneResponse } from '$lib/scene/types';

  interface Spec {
    label: string;
    value: string | number;
    mono?: boolean;
  }

  interface Props {
    title: string;
    /** Facts shown under the title, before the piece and step counts. */
    spec?: Spec[];
    backHref: string;
    backLabel: string;
    /** Parts list, with labels already in the page's language. */
    sections: BomSection[];
    /** The 3D model, or null when there is none (yet). */
    scene: SceneResponse | null;
    /** Shown instead of the print status while the course is still loading. */
    waiting?: string | null;
  }

  let { title, spec = [], backHref, backLabel, sections, scene, waiting = null }: Props = $props();

  const lang = $derived((page.data.lang as Lang | undefined) ?? 'en');
  const m = $derived(t(lang));

  // Pieces per step. Read from the link so a chosen grouping can be bookmarked.
  // Null is the automatic choice, from the size of the course.
  let stepSize = $state(parseStepSize(page.url.searchParams.get('per')));
  const autoSize = $derived(scene ? autoStepSize(scene.scene) : 8);
  const sizes = $derived(
    stepSize === null || STEP_SIZES.includes(stepSize)
      ? STEP_SIZES
      : [...STEP_SIZES, stepSize].sort((a, b) => a - b)
  );
  const steps = $derived(scene ? buildSteps(scene.scene, lang, stepSize ?? autoSize) : []);

  // Steps per printed page: one on a landscape page with a big picture, or
  // two on a portrait page. The layout is measured for US Letter paper.
  // Two per page by default: it saves paper, and the pictures stay clear.
  let perPage = $state(page.url.searchParams.get('pp') === '1' ? 1 : 2);
  // Inline <style> because @page cannot be switched by a class.
  const pageRule = $derived(
    `<style>@page { size: letter ${perPage === 1 ? 'landscape' : 'portrait'}; margin: 0.4in; }</style>`
  );
  const pieceCount = $derived(
    sections.reduce((sum, s) => sum + s.rows.reduce((a, r) => a + r.count, 0), 0)
  );

  // Size of each step picture in pixels, shaped like the space it gets on
  // the page: 7.8 x 6.8 in on a landscape page, 5.8 x 4.3 in on half a
  // portrait one, beside the parts list.
  const WIDTH = 1600;
  const pictureHeight = $derived(perPage === 1 ? 1395 : 1186);
  let images = $state<string[]>([]);
  /** Part pictures by `PartCount.icon` key. */
  let icons = $state<Record<string, string>>({});
  const ICON = 160;
  /** Above this many kinds of part, a step's list gets smaller rows to fit beside its picture. */
  const MANY_PARTS = 8;
  let done = $state(0);
  let noWebgl = $state(false);
  let mounted = $state(false);
  let host: HTMLDivElement;
  // Each drawing run gets a number; a newer run makes older ones stop.
  let run = 0;

  const ready = $derived(!waiting && (!scene || noWebgl || done === steps.length));

  async function prepare(current: SceneResponse, list: typeof steps, height: number) {
    const id = ++run;
    images = [];
    done = 0;
    if (list.length === 0) return;
    const [render, manual] = await Promise.all([
      import('$lib/scene/render'),
      import('$lib/manual/stage')
    ]);
    if (id !== run) return;
    if (!render.webglAvailable()) {
      noWebgl = true;
      return;
    }
    // One renderer for every picture, so a long course does not open a WebGL
    // context per step.
    const stage = manual.createManualStage(host, current, list);
    try {
      // The part pictures first: they are small and quick.
      const keys = [...new Set(list.flatMap((s) => s.parts.map((p) => p.icon)))];
      const drawn: Record<string, string> = {};
      for (const k of keys) drawn[k] = stage.icon(k, ICON);
      if (id !== run) return;
      icons = drawn;
      for (let i = 0; i < list.length; i++) {
        if (id !== run) return;
        images[i] = stage.picture(i, WIDTH, height);
        done = i + 1;
        // Let the page paint the progress between pictures.
        await new Promise((r) => setTimeout(r, 0));
      }
    } finally {
      stage.dispose();
    }
  }

  onMount(() => {
    mounted = true;
    return () => {
      run += 1;
    };
  });

  // Draws the pictures once the page is in the browser, and again whenever
  // the course arrives or the pieces per step or steps per page change.
  $effect(() => {
    if (!mounted || !scene) return;
    prepare(scene, steps, pictureHeight);
  });

  /** Keeps a print setting in the address, so the link brings it back. */
  function remember(name: string, value: number | null) {
    const url = new URL(page.url);
    if (value === null) url.searchParams.delete(name);
    else url.searchParams.set(name, String(value));
    replaceState(url, {});
  }

  function changeStepSize(event: Event) {
    const n = Number((event.currentTarget as HTMLSelectElement).value);
    stepSize = n || null;
    remember('per', stepSize);
  }

  function changePerPage(event: Event) {
    perPage = Number((event.currentTarget as HTMLSelectElement).value) === 2 ? 2 : 1;
    remember('pp', perPage);
  }
</script>

<svelte:head>
  <meta name="robots" content="noindex" />
  <!-- eslint-disable-next-line svelte/no-at-html-tags -- fixed text, no input in it -->
  {@html pageRule}
</svelte:head>

<article class="sheet" class:one-up={perPage === 1} class:two-up={perPage === 2}>
  <header class="head">
    <p class="kicker">{m.course.buildTitle}</p>
    <h1>{title}</h1>
    <dl class="spec">
      {#each spec as s (s.label)}
        <div>
          <dt>{s.label}</dt>
          <dd class:article-no={s.mono}>{s.value}</dd>
        </div>
      {/each}
      {#if pieceCount > 0}
        <div>
          <dt>{m.course.pieces}</dt>
          <dd>{pieceCount}</dd>
        </div>
      {/if}
      {#if steps.length}
        <div>
          <dt>{m.print.steps}</dt>
          <dd>{steps.length}</dd>
        </div>
      {/if}
    </dl>
    {#if scene && steps.length}
      <p class="print-hint">{m.print.hint}</p>
    {/if}
  </header>

  <div class="controls" aria-live="polite">
    <a href={backHref}>{backLabel}</a>
    {#if scene}
      <label class="per-step">
        {m.print.perStep}
        <select value={stepSize ?? 0} onchange={changeStepSize}>
          <option value={0}>{m.print.auto(autoSize)}</option>
          {#each sizes as n (n)}
            <option value={n}>{m.print.upTo(n)}</option>
          {/each}
        </select>
      </label>
      <label class="per-step">
        {m.print.perPage}
        <select value={perPage} onchange={changePerPage}>
          <option value={1}>{m.print.onePerPage}</option>
          <option value={2}>{m.print.twoPerPage}</option>
        </select>
      </label>
    {/if}
    <button type="button" class="pill primary" disabled={!ready} onclick={() => window.print()}>
      {m.print.print}
    </button>
    <span class="print-status">
      {#if waiting}
        {waiting}
      {:else if !scene}
        {m.print.noScene}
      {:else if noWebgl}
        {m.print.noWebgl}
      {:else if done < steps.length}
        {m.print.preparing(done + 1, steps.length)}
      {:else}
        {m.print.ready(steps.length)}
      {/if}
    </span>
  </div>

  {#if !waiting}
    <section class="parts">
      <h2>{m.course.parts}</h2>
      {#if sections.length === 0}
        <p>{m.course.noParts}</p>
      {:else}
        <div class="parts-grid">
          {#each sections as section, s (s)}
            <div>
              {#if section.title}<h3>{section.title}</h3>{/if}
              <ul>
                {#each section.rows as row (row.label)}
                  <li>
                    <span class="n">{row.count}</span>
                    {row.label}
                  </li>
                {/each}
              </ul>
            </div>
          {/each}
        </div>
      {/if}
    </section>
  {/if}

  {#if scene && steps.length}
    {#each steps as step, i (i)}
      <section class="print-step" class:page-start={i % perPage === 0} data-step={i + 1}>
        <h2>
          <span class="number">{m.print.step(i + 1, steps.length)}</span>
          {step.title}
        </h2>
        <div class="step-body">
          {#if step.parts.length}
            <div class="parts-box">
              <h3>{m.print.parts}</h3>
              <ul class="step-parts" class:many={step.parts.length > MANY_PARTS}>
                {#each step.parts as part (part.label)}
                  <li class="part">
                    {#if icons[part.icon]}
                      <img class="part-icon" src={icons[part.icon]} alt="" />
                    {:else}
                      <span class="part-icon"></span>
                    {/if}
                    <span class="n">{part.count}×</span>
                    <span>{part.label}</span>
                  </li>
                {/each}
              </ul>
              {#each step.parts.filter((p) => m.steps.powerTips[p.icon]) as part (part.icon)}
                <p class="power-tip">{m.steps.powerTips[part.icon]}</p>
              {/each}
            </div>
          {/if}
          <figure class="picture">
            {#if images[i]}
              <img
                src={images[i]}
                alt={m.print.step(i + 1, steps.length)}
                style:aspect-ratio="{WIDTH} / {pictureHeight}"
              />
            {:else if !noWebgl}
              <div class="placeholder" style:aspect-ratio="{WIDTH} / {pictureHeight}"></div>
            {/if}
          </figure>
        </div>
      </section>
    {/each}
  {/if}
</article>

<div class="offscreen" bind:this={host} aria-hidden="true"></div>

<style>
  .sheet {
    display: grid;
    gap: 1.5rem;
  }
  .head {
    padding-top: 0.9rem;
    border-top: 3px solid var(--color-rule);
  }
  .kicker {
    margin: 0 0 0.3rem;
    font-weight: 650;
  }
  h1 {
    margin: 0;
    font-size: clamp(2rem, 4.5vw, 3.4rem);
    line-height: 1;
    overflow-wrap: anywhere;
  }
  .spec {
    display: flex;
    flex-wrap: wrap;
    margin: 1rem 0 0;
    border-block: 1px solid var(--color-line);
  }
  .spec div {
    padding: 0.5rem 1.25rem 0.5rem 0;
    margin-right: 1.25rem;
  }
  .spec dt {
    font-size: 0.8rem;
    color: var(--color-ink-soft);
  }
  .spec dd {
    margin: 0;
    font-weight: 700;
  }
  .controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem 1.5rem;
  }
  .print-status {
    color: var(--color-ink-soft);
  }
  .per-step {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
  }
  .per-step select {
    padding: 0.3rem 0.5rem;
    border: 1px solid var(--color-line);
    border-radius: 0.4rem;
    background: var(--color-paper);
    font: inherit;
  }
  h2 {
    margin: 0 0 0.6rem;
    padding-top: 0.6rem;
    border-top: 2px solid var(--color-rule);
    font-size: 1.35rem;
  }
  h3 {
    margin: 0 0 0.35rem;
    font-size: 0.95rem;
  }
  .parts-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
    gap: 1rem 2rem;
  }
  ul {
    margin: 0 0 0.9rem;
    padding: 0;
    list-style: none;
  }
  li {
    padding: 0.12rem 0;
    break-inside: avoid;
  }
  .n {
    display: inline-block;
    min-width: 2.2rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .print-hint {
    margin: 0.6rem 0 0;
    color: var(--color-ink-soft);
  }
  .number {
    margin-right: 0.6rem;
  }
  /* The step's parts down the left, as in the manuals, the picture beside them. */
  .step-body {
    display: grid;
    grid-template-columns: minmax(12rem, 1fr) minmax(0, 3.5fr);
    gap: 1rem;
    align-items: start;
  }
  .picture {
    margin: 0;
    border: 1px solid var(--color-line);
  }
  .picture img,
  .placeholder {
    display: block;
    width: 100%;
  }
  .placeholder {
    background: repeating-linear-gradient(
      45deg,
      var(--color-paper),
      var(--color-paper) 8px,
      var(--color-line) 8px,
      var(--color-line) 9px
    );
  }
  .step-parts .part {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  .part-icon {
    flex: none;
    width: 3.4rem;
    height: 3.4rem;
    object-fit: contain;
  }
  .power-tip {
    margin: 0.6em 0 0;
    font-size: 0.8em;
    line-height: 1.3;
  }
  .step-parts .n {
    min-width: 2rem;
  }
  .offscreen {
    position: fixed;
    left: -10000px;
    top: 0;
    width: 1600px;
    height: 1000px;
    pointer-events: none;
  }
  @media (max-width: 760px) {
    .step-body {
      grid-template-columns: 1fr;
    }
  }
  @media print {
    :global(body > header),
    :global(body > footer),
    :global(header:has(> nav)),
    :global(footer) {
      display: none !important;
    }
    :global(main.wrap) {
      padding: 0 !important;
      max-width: none !important;
    }
    :global(html),
    :global(body) {
      background: #fff !important;
    }
    .controls,
    .offscreen {
      display: none;
    }
    .sheet {
      display: block;
      font-size: 10pt;
    }
    .sheet > :global(* + *) {
      margin-top: 0.15in;
    }
    .head {
      border-top: 0;
      padding-top: 0;
    }
    h1 {
      font-size: 24pt;
    }
    h3 {
      font-size: 10pt;
    }
    li {
      padding: 0.02in 0;
    }
    ul {
      margin-bottom: 0.08in;
    }
    .print-hint {
      font-size: 9pt;
    }
    /* The whole parts list: sections one under the other, each spread over
       columns, so even a big course fits on the first page or two. */
    .parts-grid {
      display: block;
      font-size: 9pt;
    }
    .parts-grid > div + div {
      margin-top: 0.1in;
    }
    .parts-grid ul {
      columns: 4;
      column-gap: 0.25in;
    }
    .parts-grid li {
      padding: 0.01in 0;
    }
    .one-up .parts-grid {
      font-size: 8.5pt;
    }
    .one-up .parts-grid ul {
      columns: 5;
    }
    .one-up .parts-grid h3 {
      margin-bottom: 0.03in;
    }

    /* Each step: the title on top, then the step's parts in a column on the
       left and the picture beside them. The page sizes come from the @page
       rule in the head (US Letter, 0.4 in margins); the first step of each
       page starts a page. */
    .print-step {
      margin: 0 !important;
      break-inside: avoid;
    }
    .print-step.page-start {
      break-before: page;
    }
    .print-step h2 {
      margin: 0 0 0.1in;
      padding: 0;
      border: 0;
      font-size: 15pt;
    }
    .step-body {
      gap: 0.2in;
    }
    /* A list margin at the bottom of a full page would push a blank page. */
    .print-step ul {
      margin-bottom: 0;
    }
    .picture img {
      print-color-adjust: exact;
      -webkit-print-color-adjust: exact;
    }

    /* One step per landscape page: 10.2 x 7.7 in to print on. */
    .one-up .step-body {
      grid-template-columns: 2.2in 7.8in;
    }
    .one-up .print-step h2 {
      font-size: 18pt;
    }
    .one-up .print-step h3 {
      font-size: 11pt;
    }
    .one-up .step-parts {
      font-size: 10pt;
    }
    .one-up .part-icon {
      width: 0.5in;
      height: 0.5in;
    }
    .one-up .many {
      font-size: 9pt;
    }
    .one-up .many .part-icon {
      width: 0.34in;
      height: 0.34in;
    }
    .one-up .many li {
      padding: 0;
    }

    /* Two steps per portrait page: 7.7 x 10.2 in, so 5 in for each step. */
    .two-up .step-body {
      grid-template-columns: 1.7in 5.8in;
    }
    .two-up .print-step {
      font-size: 9pt;
    }
    .two-up .print-step:not(.page-start) {
      margin-top: 0.15in !important;
      padding-top: 0.15in;
      border-top: 1px dashed #888;
    }
    .two-up .part-icon {
      width: 0.34in;
      height: 0.34in;
    }
    .two-up .step-parts {
      font-size: 8pt;
    }
    .two-up .print-step li {
      padding: 0;
    }
    .two-up .many {
      font-size: 7.5pt;
    }
    .two-up .many .part-icon {
      width: 0.24in;
      height: 0.24in;
    }
  }
</style>
