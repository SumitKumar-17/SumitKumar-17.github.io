import { buildFull } from "$lib/llms";

export const prerender = true;

export function GET() {
  return new Response(buildFull(), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
