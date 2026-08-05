// The demo server. Womble's `html` is environment-agnostic, so there is
// nothing framework-shaped here: a route returns a string.
//
// `defineComponents()` runs before the first response, because stringifying an
// island tag needs that component's definition in the registry — the same
// definition the browser will hydrate against, which is what makes a
// server/client divergence structurally impossible.

import { defineComponents } from "./components/mod.ts";
import { homePage } from "./pages/home.ts";
import { boardPage } from "./pages/board.ts";
import { labPage } from "./pages/lab.ts";
import { STYLESHEET } from "./pages/styles.ts";

const PORT = 8000;

await defineComponents();

const pages: Record<string, () => string> = {
  "/": homePage,
  "/board": boardPage,
  "/lab": labPage,
};

const handler = (req: Request): Promise<Response> | Response => {
  const { pathname } = new URL(req.url);

  const page = pages[pathname];
  if (page) return html(page());

  if (pathname === "/demo/styles.css") {
    return new Response(STYLESHEET, {
      headers: { "content-type": "text/css; charset=utf-8" },
    });
  }
  if (pathname === "/demo/client.js") {
    return file("./demo/dist/client.js", "text/javascript; charset=utf-8");
  }
  if (pathname === "/demo/client.js.map") {
    return file("./demo/dist/client.js.map", "application/json; charset=utf-8");
  }

  return new Response("Not found", { status: 404 });
};

const html = (body: string): Response =>
  new Response(body, {
    headers: { "content-type": "text/html; charset=utf-8" },
  });

const file = async (path: string, contentType: string): Promise<Response> => {
  try {
    return new Response(await Deno.readTextFile(path), {
      headers: { "content-type": contentType },
    });
  } catch {
    return new Response(
      "Not found — run `deno task build` to bundle the client.",
      { status: 404 },
    );
  }
};

Deno.serve({ port: PORT }, handler);
