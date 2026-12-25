<script lang="ts"></script>

<footer class="layout-md mt-20 text-lg flex flex-col">
  <div class="row">
    <span>X</span>
    <hr />
    <a class="link" href="https://x.com/SumitK371">@SumitK371</a>
  </div>
  <div class="row">
    <span>GitHub</span>
    <hr />
    <a class="link" href="https://github.com/SumitKumar-17">@SumitKumar-17</a>
  </div>
  <div class="row">
    <span>LinkedIn</span>
    <hr />
    <a class="link" href="https://www.linkedin.com/in/sumitkumar371"
      >sumitkumar371</a
    >
  </div>
  <div class="row">
    <span>Email</span>
    <hr />
    <a class="link" href="mailto:sumitkanpur2005@gmail.com"
      >sumitkanpur2005@gmail.com</a
    >
  </div>
  <div class="row">
    <span>Open source</span>
    <hr />
    <a class="link" href="/oss">Pull requests</a>
  </div>
  <div class="row">
    <span>Notes</span>
    <hr />
    <a class="link" href="/notes">Wanna write some notes?</a>
  </div>
</footer>

<style lang="postcss">
  @reference "../../app.css";
  .row {
    @apply flex items-center space-x-4;
  }

  .row span {
    @apply text-neutral-500 whitespace-nowrap flex-shrink-0;
  }

  .row hr {
    @apply w-full mt-0.5 border-neutral-300 border-dotted;
  }

  .row a {
    @apply whitespace-nowrap flex-shrink-0;
  }
</style>
