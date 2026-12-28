<script lang="ts">
  import { slugify } from "$lib/slug";

  export let source: string;

  // Section headings (##) outside code blocks.
  $: headings = [
    ...source.replace(/^```[\s\S]*?^```/gm, "").matchAll(/^## (.+)$/gm),
  ].map((match) => ({
    id: slugify(match[1]),
    text: match[1].replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*_]/g, ""),
  }));

  let scrollY = 0;
  let active = "";
  // The last heading that has passed the top part of the window.
  $: if (scrollY >= 0 && typeof document !== "undefined") {
    active =
      headings.findLast(
        ({ id }) =>
          (document.getElementById(id)?.getBoundingClientRect().top ??
            Infinity) < 160,
      )?.id ?? "";
  }
</script>

<svelte:window bind:scrollY />

{#if headings.length >= 3}
  <nav class="toc" aria-label="Table of contents">
    <p class="text-black font-semibold mb-2">On this page</p>
    <ul>
      {#each headings as heading}
        <li>
          <a
            href="#{heading.id}"
            class:active={active === heading.id}
            aria-current={active === heading.id ? "location" : undefined}
            >{heading.text}</a
          >
        </li>
      {/each}
    </ul>
  </nav>
{/if}

<style lang="postcss">
  @reference "../../app.css";

  /* A box above the post, or a side column when the window is wide enough. */
  .toc {
    @apply mb-8 rounded-lg border border-neutral-200 p-4 text-sm;
  }

  .toc a {
    @apply block py-1 pl-3 border-l-2 border-transparent;
    @apply text-neutral-500 hover:text-black;
  }

  .toc a.active {
    @apply border-neutral-900 text-black font-medium;
  }

  @media (min-width: 1280px) {
    .toc {
      @apply fixed top-32 w-60 m-0 border-0 rounded-none p-0 overflow-y-auto;
      left: calc(50% + 24rem + 1rem);
      max-height: calc(100vh - 12rem);
    }
  }
</style>
