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
