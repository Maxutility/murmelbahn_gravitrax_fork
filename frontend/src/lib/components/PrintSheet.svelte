<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { replaceState } from '$app/navigation';
  import CoursePlan from '$lib/components/CoursePlan.svelte';
  import { t } from '$lib/i18n/messages';
  import type { Lang } from '$lib/i18n/lang';
  import type { BomSection } from '$lib/bom';
  import { STEP_SIZES, buildSteps, parseStepSize } from '$lib/scene/steps';
  import type { CourseView } from '$lib/scene/render';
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
  let stepSize = $state(parseStepSize(page.url.searchParams.get('per')));
  const sizes = $derived(
    STEP_SIZES.includes(stepSize) ? STEP_SIZES : [...STEP_SIZES, stepSize].sort((a, b) => a - b)
  );
  const steps = $derived(scene ? buildSteps(scene.scene, lang, stepSize) : []);

  // Steps per printed page: one on a landscape page with a big picture, or
  // two on a portrait page. The layout is measured for US Letter paper.
  let perPage = $state(page.url.searchParams.get('pp') === '2' ? 2 : 1);
  // Inline <style> because @page cannot be switched by a class.
  const pageRule = $derived(
    `<style>@page { size: letter ${perPage === 1 ? 'landscape' : 'portrait'}; margin: 0.4in; }</style>`
  );
  const pieceCount = $derived(
    sections.reduce((sum, s) => sum + s.rows.reduce((a, r) => a + r.count, 0), 0)
  );

  // Size of each step picture in pixels: about 300 dpi at two thirds of an A4
  // page's width.
  const WIDTH = 1600;
  const HEIGHT = 1000;
  let images = $state<string[]>([]);
  let done = $state(0);
  let noWebgl = $state(false);
  let mounted = $state(false);
  let host: HTMLDivElement;
  // Each drawing run gets a number; a newer run makes older ones stop.
  let run = 0;

  const ready = $derived(!waiting && (!scene || noWebgl || done === steps.length));

  async function prepare(current: SceneResponse, list: typeof steps) {
    const id = ++run;
    images = [];
    done = 0;
    if (list.length === 0) return;
    const render = await import('$lib/scene/render');
    if (id !== run) return;
    if (!render.webglAvailable()) {
      noWebgl = true;
      return;
    }
    // One renderer for every picture, so a long course does not open a WebGL
    // context per step.
    const view: CourseView = render.createCourseView(host, current, {
      autoplay: false,
      steps: list,
      light: true
    });
    try {
      for (let i = 0; i < list.length; i++) {
        if (id !== run) return;
        images[i] = view.still(i, WIDTH, HEIGHT);
        done = i + 1;
        // Let the page paint the progress between pictures.
        await new Promise((r) => setTimeout(r, 0));
      }
    } finally {
      view.dispose();
    }
  }

  onMount(() => {
    mounted = true;
    return () => {
      run += 1;
    };
  });

  // Draws the pictures once the page is in the browser, and again whenever
  // the course arrives or the pieces per step change.
  $effect(() => {
    if (!mounted || !scene) return;
    prepare(scene, steps);
  });

  /** Keeps a print setting in the address, so the link brings it back. */
  function remember(name: string, value: number) {
    const url = new URL(page.url);
    url.searchParams.set(name, String(value));
    replaceState(url, {});
  }

  function changeStepSize(event: Event) {
    stepSize = Number((event.currentTarget as HTMLSelectElement).value);
    remember('per', stepSize);
  }

  function changePerPage(event: Event) {
    perPage = Number((event.currentTarget as HTMLSelectElement).value) === 2 ? 2 : 1;
    remember('pp', perPage);
  }

  const builtUpTo = (i: number) => ({
    tiles: new Set(steps.slice(0, i + 1).flatMap((s) => s.tiles)),
    rails: new Set(steps.slice(0, i + 1).flatMap((s) => s.rails))
  });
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
        <select value={stepSize} onchange={changeStepSize}>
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
      {@const built = builtUpTo(i)}
      <section class="print-step" class:page-start={i % perPage === 0} data-step={i + 1}>
        <h2>
          <span class="number">{m.print.step(i + 1, steps.length)}</span>
          {step.title}
        </h2>
        <div class="step-top">
          <figure class="picture">
            {#if images[i]}
              <img src={images[i]} alt={m.print.step(i + 1, steps.length)} />
            {:else if !noWebgl}
              <div class="placeholder"></div>
            {/if}
          </figure>
          <div class="plan">
            <CoursePlan
              data={scene}
              built={built.tiles}
              builtRails={built.rails}
              marked={new Set(step.tiles)}
              compact
              light
            />
          </div>
        </div>
        <div class="step-lists">
          {#if step.placements.length}
            <div class="add-box">
              <h3>{m.print.add}</h3>
              <ol class="placements">
                {#each step.placements as p, n (n)}
                  <li>
                    <span class="print-badge">{n + 1}</span>
                    <span>
                      {p.label}{#if p.stack}<small>
                          {p.tile < 0 ? m.steps.of : m.steps.on}
                          {p.stack}
                        </small>{/if}
                    </span>
                  </li>
                {/each}
              </ol>
            </div>
          {/if}
          {#if step.parts.length}
            <div class="parts-box">
              <h3>{m.print.parts}</h3>
              <ul class="step-parts">
                {#each step.parts as part (part.label)}
                  <li><span class="n">{part.count}</span> {part.label}</li>
                {/each}
              </ul>
            </div>
          {/if}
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
  ul,
  ol {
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
  .step-top {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
    break-inside: avoid;
    gap: 1rem;
    align-items: start;
  }
  .step-lists {
    display: grid;
    grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
    gap: 1rem;
    margin-top: 0.75rem;
  }
  .picture {
    margin: 0;
    border: 1px solid var(--color-line);
  }
  .picture img,
  .placeholder {
    display: block;
    width: 100%;
    aspect-ratio: 16 / 10;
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
  .placements li {
    display: flex;
    gap: 0.5rem;
    align-items: baseline;
  }
  .placements small {
    margin-left: 0.35em;
    color: var(--color-ink-soft);
  }
  .print-badge {
    flex: none;
    display: inline-grid;
    place-items: center;
    width: 1.45rem;
    height: 1.45rem;
    border: 2px solid var(--color-ink);
    border-radius: 50%;
    background: #f0b33c;
    font-size: 0.8rem;
    font-weight: 700;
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
    .step-top,
    .step-lists {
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
    ul,
    ol {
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

    /* Each step is one grid: the title on top, the picture with the plan and
       the step's parts beside it, and what to put down across the full width
       underneath. The page sizes come from the @page rule in the head (US
       Letter, 0.4 in margins); the first step of each page starts a page. */
    .print-step {
      display: grid;
      grid-template-areas:
        'title title'
        'pic plan'
        'pic parts'
        'add add';
      grid-template-rows: auto auto 1fr auto;
      align-content: start;
      gap: 0.1in 0.25in;
      box-sizing: border-box;
      margin: 0 !important;
      break-inside: avoid;
    }
    .print-step.page-start {
      break-before: page;
    }
    /* A list margin at the bottom of a full page would push a blank page. */
    .print-step ul,
    .print-step ol {
      margin-bottom: 0;
    }
    .step-top,
    .step-lists {
      display: contents;
    }
    .print-step h2 {
      grid-area: title;
      margin: 0;
      padding: 0;
      border: 0;
      font-size: 15pt;
    }
    .picture {
      grid-area: pic;
      align-self: start;
    }
    .plan {
      grid-area: plan;
      align-self: start;
    }
    .plan :global(svg) {
      width: 100%;
    }
    .add-box {
      grid-area: add;
    }
    .parts-box {
      grid-area: parts;
    }
    .placements {
      columns: 3;
      column-gap: 0.25in;
    }
    .print-badge {
      width: 0.22in;
      height: 0.22in;
      font-size: 8pt;
      print-color-adjust: exact;
      -webkit-print-color-adjust: exact;
    }
    .picture img {
      print-color-adjust: exact;
      -webkit-print-color-adjust: exact;
    }

    /* One step per landscape page: 10.2 x 7.7 in to print on. */
    .one-up .print-step {
      grid-template-columns: 7in minmax(0, 1fr);
      font-size: 11pt;
    }
    .one-up .plan :global(svg) {
      max-height: 2in;
    }
    .one-up .print-step h2 {
      font-size: 18pt;
    }
    .one-up .print-step h3 {
      font-size: 11pt;
    }
    .one-up .step-parts {
      columns: 2;
      column-gap: 0.15in;
      font-size: 10pt;
    }
    .one-up .print-badge {
      width: 0.26in;
      height: 0.26in;
      font-size: 9pt;
    }

    /* Two steps per portrait page: 7.7 x 10.2 in, so 5 in for each step. */
    .two-up .print-step {
      grid-template-columns: 4.4in minmax(0, 1fr);
      gap: 0.08in 0.2in;
      font-size: 9pt;
    }
    .two-up .print-step:not(.page-start) {
      margin-top: 0.15in !important;
      padding-top: 0.15in;
      border-top: 1px dashed #888;
    }
    .two-up .plan :global(svg) {
      max-height: 1.25in;
    }
    .two-up .step-parts {
      columns: 2;
      column-gap: 0.15in;
      font-size: 8pt;
    }
    .two-up .print-step li {
      padding: 0.01in 0;
    }
  }
</style>
