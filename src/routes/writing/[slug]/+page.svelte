<script lang="ts">
  import Seo from "$lib/components/Seo.svelte";
  import Markdown from "$lib/components/Markdown.svelte";
  import Contents from "../Contents.svelte";
  import { formatTime } from "$lib/utils";
  import type { PageData } from "./$types";

  export let data: PageData;
  $: post = data.post;
  // First raster image in the post (SVGs can't be used for link previews).
  $: previewImage =
    post.content?.match(/!\[[^\]]*\]\(([^)\s]+\.(?:png|jpe?g|webp))/i)?.[1] ??
    null;
  $: minutes = Math.max(1, Math.round(post.content.split(/\s+/).length / 220));
</script>

<Seo
  title="{post.title} – Sumit Kumar"
  description={post.lead}
  image={previewImage}
  type="article"
/>

<article class="post layout-md py-12">
  <p class="mb-10 text-sm">
    <a class="link" href="/writing">← All writing</a>
  </p>

  <header class="mb-10 pb-8 border-b border-neutral-200">
    <p class="text-sm font-medium text-neutral-500 mb-3">
      {post.topic ?? "Technology"}
    </p>
    <h1
      class="text-black text-3xl sm:text-4xl font-bold leading-tight tracking-tight"
    >
      {post.title}
    </h1>
    <p class="mt-4 text-lg sm:text-xl leading-relaxed text-neutral-600">
      {post.lead}
    </p>
    <p class="mt-5 text-sm text-neutral-500">
      <span class="text-black font-medium">Sumit Kumar</span>
      · {formatTime("%B %-d, %Y", post.date)} · {minutes} min read
    </p>
  </header>

  {#key post.title}
    <Contents source={post.content} />
    <Markdown source={post.content} />
  {/key}

  {#if data.older || data.newer}
    <nav
      class="mt-16 pt-8 border-t border-neutral-200 grid gap-4 sm:grid-cols-2"
      aria-label="More writing"
    >
      {#if data.older}
        <a class="next" href="/writing/{data.older.slug}">
          <span class="text-sm text-neutral-500">← Older</span>
          <span class="text-black font-medium">{data.older.title}</span>
        </a>
      {/if}
      {#if data.newer}
        <a class="next sm:col-start-2 sm:text-right" href="/writing/{data.newer.slug}">
          <span class="text-sm text-neutral-500">Newer →</span>
          <span class="text-black font-medium">{data.newer.title}</span>
        </a>
      {/if}
    </nav>
  {/if}
</article>

<style lang="postcss">
  @reference "../../../app.css";

  .next {
    @apply flex flex-col gap-1 rounded-lg border border-neutral-200 p-4;
    @apply hover:border-neutral-400 transition-colors;
  }

  /* Long-form reading styles, only on post pages. */
  .post :global(.md-output p),
  .post :global(.md-output li) {
    @apply text-[17px] leading-[1.75] text-neutral-800;
  }

  .post :global(.md-output p) {
    @apply mb-5;
  }

  .post :global(.md-output h2) {
    @apply text-2xl font-bold tracking-tight mt-14 mb-4;
  }

  .post :global(.md-output h3) {
    @apply text-lg mt-10 mb-3;
  }

  .post :global(.md-output img) {
    @apply mx-auto my-8 border border-neutral-200;
  }

  .post :global(.md-output .code-block) {
    @apply my-7 rounded-lg border border-neutral-200 bg-neutral-50;
  }

  .post :global(.md-output .code-block pre) {
    @apply rounded-lg bg-transparent;
  }

  /* The language, above the code. */
  .post :global(.md-output .code-block:not([data-lang=""])::before) {
    content: attr(data-lang);
    @apply block px-4 py-1.5 text-xs font-medium uppercase tracking-wide;
    @apply text-neutral-500 border-b border-neutral-200;
  }

  .post :global(.md-output p code),
  .post :global(.md-output li code),
  .post :global(.md-output td code) {
    @apply rounded bg-orange-50 px-1.5 py-0.5 text-[0.88em] text-orange-800;
  }

  .post :global(.md-output a.link) {
    @apply text-blue-700 decoration-blue-300;
    @apply hover:text-blue-900 hover:decoration-blue-900;
  }

  /* Key terms get a marker stroke. */
  .post :global(.md-output strong) {
    @apply text-black font-semibold;
    background: linear-gradient(transparent 62%, #fde68a 62%);
  }

  .post :global(.md-output blockquote) {
    @apply rounded-r-md border-l-4 border-orange-400 bg-orange-50 py-3 pr-4;
    @apply not-italic text-neutral-800;
  }

  /* Long lines wrap rather than showing a bar under each block. */
  .post :global(.md-output pre code) {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
</style>
