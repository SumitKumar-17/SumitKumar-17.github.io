<script lang="ts">
  import { ArrowUp } from "lucide-svelte";
  import { fade } from "svelte/transition";

  import { page } from "$app/stores";

  let scrollY = 0;

  // Only the long pages: individual posts and the projects list.
  $: enabled =
    $page.url.pathname.startsWith("/writing/") ||
    $page.url.pathname === "/projects";
</script>

<svelte:window bind:scrollY />

{#if enabled && scrollY > 800}
  <button
    type="button"
    class="back-to-top"
    aria-label="Back to top"
    transition:fade={{ duration: 150 }}
    on:click={() => window.scrollTo({ top: 0 })}
  >
    <ArrowUp size={16} strokeWidth={1.8} />
    Top
  </button>
{/if}

<style lang="postcss">
  @reference "../../app.css";
  .back-to-top {
    @apply fixed bottom-4 right-4 z-20 inline-flex items-center gap-1.5;
    @apply text-sm font-medium text-black bg-white border border-neutral-300;
    @apply rounded-full px-3.5 py-2 shadow-md cursor-pointer;
    @apply hover:bg-neutral-100 hover:border-neutral-400 transition-colors;
  }
</style>
