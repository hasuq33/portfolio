const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
const { renderToStaticMarkup } = require("react-dom/server");

// Exercise the Next.js server components without running a backend or a bundler.
const resolve = Module._resolveFilename;
const load = Module._load;
Module._resolveFilename = function (request, ...args) {
  if (request.startsWith("@/"))
    request = path.resolve(__dirname, "../src", request.slice(2));
  return resolve.call(this, request, ...args);
};
Module._load = function (request, ...args) {
  if (request === "server-only") return {};
  return load.call(this, request, ...args);
};
for (const extension of [".ts", ".tsx"]) {
  require.extensions[extension] = (module, filename) => {
    const { outputText } = ts.transpileModule(
      fs.readFileSync(filename, "utf8"),
      {
        fileName: filename,
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
          esModuleInterop: true,
        },
      },
    );
    module._compile(outputText, filename);
  };
}

const {
  EngineeringJournal,
} = require("../src/components/website/home/EngineeringJournal.tsx");
const {
  websiteProductMenu,
  companyLinks,
  liveWebsiteLinks,
  websiteRoutes,
} = require("../src/config/website-navigation.ts");
const sitemap = require("../src/app/sitemap.ts").default;
const robots = require("../src/app/robots.ts").default;

process.env.BACKEND_URL = "http://127.0.0.1:8000";

test("home journal revalidates the public feed and renders three links with their canonical paths", async (t) => {
  const records = ["alpha", "beta", "gamma", "delta"].map((slug, index) => ({
    _id: slug,
    slug,
    title: "Test article " + slug,
    excerpt: "Fixture excerpt",
    categoryId:
      index === 0 ? { name: "Engineering", slug: "engineering" } : null,
    publishedAt: "2026-11-01T12:00:00.000Z",
  }));
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "http://127.0.0.1:8000/public/blogs?page=1");
    assert.deepEqual(options.next, { revalidate: 300 });
    assert.equal(options.cache, undefined);
    return Response.json({ records });
  });

  const html = renderToStaticMarkup(await EngineeringJournal());
  assert.equal([...html.matchAll(/<article>/g)].length, 3);
  assert.match(html, /href="\/blog\/engineering\/alpha"/);
  assert.match(html, /href="\/blog\/beta"/);
  assert.match(html, /datetime="2026-11-01T12:00:00\.000Z"/i);
  assert.doesNotMatch(html, /Test article delta/);
});

test("journal retains the browse link when the public backend is unavailable", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Offline");
  });
  const html = renderToStaticMarkup(await EngineeringJournal());
  assert.match(html, /href="\/blog"/);
  assert.doesNotMatch(html, /<article>/);
});

test("navigation exposes approved product previews and hides unimplemented destinations", () => {
  assert.deepEqual(
    websiteProductMenu.map((industry) => industry.id),
    ["retail", "productivity"],
  );
  assert.deepEqual(
    companyLinks.map((link) => link.href),
    ["/#about-balark", "/blog"],
  );
  assert.deepEqual(
    liveWebsiteLinks([
      websiteRoutes.privacy,
      websiteRoutes.terms,
      websiteRoutes.support,
    ]),
    [],
  );
});

test("sitemap and robots use the configured public origin", (t) => {
  const previous = process.env.SITE_URL;
  t.after(() => {
    if (previous === undefined) delete process.env.SITE_URL;
    else process.env.SITE_URL = previous;
  });
  process.env.SITE_URL = "https://balark.example";
  assert.deepEqual(
    sitemap().map((page) => page.url),
    [
      "https://balark.example/",
      "https://balark.example/blogs",
      "https://balark.example/contactus",
    ],
  );
  assert.equal(robots().sitemap, "https://balark.example/sitemap.xml");
  assert.ok(robots().rules.disallow.includes("/web"));
});

test("blog display links preserve scroll, search, category and pagination", async (t) => {
  const BlogsPage = require("../src/app/(website)/blogs/page.tsx").default;
  const Link = require("next/link").default;
  t.mock.method(globalThis, "fetch", async (url) =>
    Response.json(String(url).endsWith("/categories") ? [] : {
      records: [], total: 30, page: 2, limit: 12,
    }),
  );
  function find(node, predicate) {
    if (Array.isArray(node)) return node.flatMap(child => find(child, predicate));
    if (!node || typeof node !== "object") return [];
    return [...(predicate(node) ? [node] : []), ...find(node.props?.children, predicate)];
  }
  for (const view of ["cards", "list"]) {
    const tree = await BlogsPage({ searchParams: Promise.resolve({
      search: "ERP & CRM", category: "engineering", page: "2", view,
    }) });
    const [display] = find(tree, node => node.props?.["aria-label"] === "Blog display");
    const links = find(display, node => node.type === Link);
    assert.equal(links.length, 2);
    for (const [index, link] of links.entries()) {
      assert.equal(link.props.scroll, false);
      const url = new URL(link.props.href, "https://balark.example");
      assert.equal(url.pathname, "/blogs");
      assert.deepEqual(Object.fromEntries(url.searchParams), {
        search: "ERP & CRM", category: "engineering", page: "2",
        view: index === 0 ? "cards" : "list",
      });
      assert.equal(link.props["aria-current"], url.searchParams.get("view") === view ? "page" : undefined);
    }
  }
});

test("the shared website brand uses Next.js navigation", () => {
  const { BalarkBrand } = require("../src/components/website/BalarkBrand.tsx");
  const brand = BalarkBrand();
  assert.equal(brand.type, require("next/link").default);
  assert.equal(brand.props.href, "/");
});
