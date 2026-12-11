import type { APIRoute } from "astro";
import { LLMS_FULL_TXT } from "../content/llms";

export const GET: APIRoute = () =>
  new Response(LLMS_FULL_TXT, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
