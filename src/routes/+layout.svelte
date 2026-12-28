<script lang="ts">
  import "@fontsource/newsreader/400-italic.css";
  import "../app.css";

  import { browser, dev } from "$app/environment";
  import { injectAnalytics } from "@vercel/analytics/sveltekit";

  import { fade } from "svelte/transition";

  injectAnalytics({ mode: dev ? "development" : "production" });

  import Header from "$lib/components/Header.svelte";
  import Footer from "$lib/components/Footer.svelte";
  import BackToTop from "$lib/components/BackToTop.svelte";
  import type { LayoutData } from "./$types";

  export let data: LayoutData;

  const isMobile = browser && /Android|iPhone/i.test(navigator.userAgent);
  const reducedMotion =
    browser && matchMedia("(prefers-reduced-motion: reduce)").matches;
</script>

<Header />

{#if isMobile || reducedMotion}
  <!--
    Disable page transitions on mobile due to a browser engine bug.
    Also disable them for reduced-motion users.
  -->
  <main>
    <slot />
  </main>
{:else}
  <!-- Fade only: a moving <main> would drag position: fixed children with it. -->
  {#key data.pathname}
    <main in:fade={{ duration: 350, delay: 350 }} out:fade={{ duration: 350 }}>
      <slot />
    </main>
  {/key}
{/if}

<Footer />
<BackToTop />
