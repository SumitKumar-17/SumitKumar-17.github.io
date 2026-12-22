import { buildIndex } from "$lib/llms";

export const prerender = true;

export function GET() {
  return new Response(buildIndex(), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
