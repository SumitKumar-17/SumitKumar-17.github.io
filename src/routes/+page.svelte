<script lang="ts">
  import { ArrowUpRight } from "lucide-svelte";

  import Seo from "$lib/components/Seo.svelte";

  const featuredProjects = [
    {
      name: "KeystoneDB",
      href: "/projects/keystonedb",
      desc: "custom relational database engine with its own SQL parser",
    },
    {
      name: "sandkiln",
      href: "/projects/sandkiln",
      desc: "hardware-isolated Firecracker microVMs for running untrusted code",
    },
    {
      name: "TimeFS",
      href: "/projects/timefs",
      desc: "userspace filesystem with time travel - content-addressed history you can branch and merge",
    },
    {
      name: "Cache-Pot",
      href: "/projects/cache-pot",
      desc: "Redis-compatible memory engine for AI agents, one server instead of four",
    },
    {
      name: "Mini RISC Processor",
      href: "/projects/mini-risc-processor",
      desc: "pipelined RISC processor in Verilog, run on an FPGA",
    },
  ];
</script>

<Seo
  title="Sumit Kumar"
  description="Final-year dual degree (B.Tech + M.Tech) CS student at IIT Kharagpur. Building systems, databases, compilers, and things I get too invested in."
/>

<div class="layout-md intro">
  <div class="intro-text">
    <p class="text-black text-2xl leading-snug font-light" id="sumit-is">
      <span class="g">is a</span> student<span class="g">,</span><br />
      researcher<span class="g">,</span><br />
      systems tinkerer<span class="g">, and</span><br />
      builder<span class="g">.</span>
    </p>

    <div class="flex flex-wrap gap-2 mt-7">
      <a class="pill pill-dark" href="/resume">Resume</a>
      <a class="pill" href="/projects">Projects</a>
      <a class="pill" href="/writing">Writing</a>
      <a class="pill" href="/oss">Open source</a>
    </div>
  </div>

  <img
    class="portrait"
    src="/assets/images/site/sumit.webp"
    alt="Sumit Kumar in a navy hoodie, with a lake and hills behind him"
    width="800"
    height="1000"
    fetchpriority="high"
  />
</div>

<div class="layout-md text-lg space-y-14">
  <div class="space-y-5">
    <p>
      I'm in my final year of the dual degree (B.Tech + M.Tech) program in <a
        class="link"
        href="/resume"
      >
        Computer Science and Engineering
      </a>
      at the
      <a class="link" href="https://www.iitkgp.ac.in/">
        Indian Institute of Technology, Kharagpur
      </a>.
    </p>

    <p>
      I like working on <em>systems</em> - databases, compilers, distributed systems,
      GPU and AI infra and other lots of other things. I have a habit of turning ordinary
      course assignments, or a small tool I needed, into projects I get way too invested
      in.
    </p>

    <p>
      Towards that goal, I care about understanding how things work from the
      ground up: writing a SQL parser instead of using one, building a mini
      Kafka to understand why the real one is fast, implementing my own RISC
      processor instead of just studying one.
    </p>
  </div>

  <div class="leading-snug space-y-4">
    <p class="pb-2">Notable projects:</p>

    {#each featuredProjects as project}
      <a class="project-pair" href={project.href}>
        <div class="text-black font-medium">
          {project.name}
          <ArrowUpRight size={18} class="inline text-neutral-400" />
        </div>
        <div>
          <p>{project.desc}</p>
        </div>
      </a>
    {/each}
  </div>

  <div class="space-y-2">
    <p class="text-black font-semibold">Open source</p>
    <p>
      I send patches to some open source repos in my free time such as FFmpeg,
      ClickHouse, LiveKit, Ubicloud, Supabase.
      <a class="link" href="/oss">Check them out</a>.
    </p>
  </div>

  <div class="space-y-5">
    <p>
      I've interned at <a class="link" href="https://www.atlassian.com/">
        Atlassian
      </a>, <a class="link" href="https://paralleldots.com/">ParallelDots</a>,
      <a class="link" href="https://qficapital.in/">QFI Capital</a>, and
      <a class="link" href="https://autonmis.com/">Autonmis</a>.
    </p>

    <p>
      I'm also a developer for
      <a class="link" href="https://www.instagram.com/iitkgp.springfest/">
        Spring Fest
      </a>, IIT Kharagpur's annual cultural festival - one of the student-run
      cultural societies, not a course or a job, where I help build and scale
      the platform that actually runs the fest: registrations, ticketing,
      payments, and event access for tens of thousands of attendees.
    </p>

    <p>
      Before college, I spent a couple of years deep in JEE and other
      engineering entrance exam prep - it paid off, and I made it into IIT.
    </p>

    <p>
      Other interests: basketball, swimming, sleeping in, and traveling. I also
      spent two years volunteering with NSS on campus.
    </p>
  </div>

  <div class="space-y-5">
    <img
      alt="A black-and-white photograph of the Howrah Bridge across the Hooghly river in Kolkata"
      src="/assets/images/site/kolkata-landscape.webp"
      width="1200"
      height="628"
      loading="lazy"
      decoding="async"
    />
  </div>
</div>

<style lang="postcss">
  @reference "../app.css";
  .g {
    @apply text-neutral-400;
  }

  /* Photo above the words on a phone, beside them from tablet width. */
  .intro {
    @apply flex flex-col-reverse gap-8 mb-16;
    @apply sm:flex-row sm:items-center sm:justify-between sm:gap-12;
  }

  .portrait {
    @apply w-48 sm:w-64 h-auto rounded-2xl shadow-lg ring-1 ring-black/5;
    @apply shrink-0;
  }

  .pill {
    @apply rounded-full border border-neutral-300 px-4 py-1.5 text-sm;
    @apply font-medium text-black transition-colors;
    @apply hover:border-neutral-900;
  }

  .pill-dark {
    @apply border-neutral-900 bg-neutral-900 text-white hover:bg-neutral-700;
  }

  em {
    @apply font-serif text-[110%] leading-[100%];
  }

  .project-pair {
    @apply grid sm:grid-cols-[1fr,2fr] gap-y-1 -mx-3 px-3 py-2 hover:bg-neutral-100 transition-colors;
  }
</style>
