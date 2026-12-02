import { test } from "bun:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "parse5";
import { build, createServer, preview } from "vite";
import { renderSiteView, siteViews } from "../scripts/site-views.mjs";

const source = `<!doctype html>
<html lang="en" data-response-mode="details">
<head>
  <link rel="canonical" href="https://friedmanandsinghal.com/">
  <meta property="og:url" content="https://friedmanandsinghal.com/">
  <meta name="robots" content="index, follow">
  <link rel="stylesheet" href="/src/styles.css">
  <script type="module" src="/src/main.ts"></script>
</head>
<body>
  <main>
    <section data-planning-only>
      <div>Draft <div>nested draft</div></div>
      <p data-public-only>Nested public content must also go.</p>
    </section>
    <section data-public-only><div>Confirmed <div>guest detail</div></div></section>
    <p id="shared">Shared &amp; unchanged</p>
    <template><p data-planning-only>Template draft</p><p>Template shared</p></template>
    <a href="/wedding-weekend.ics">Calendar</a>
    <a href="#shared">Jump</a>
    <svg><use href="#i-mail"></use></svg>
  </main>
</body>
</html>`;

function elements(html) {
  const nodes = [];
  const visit = (node) => {
    if (node.tagName) nodes.push(node);
    for (const child of node.childNodes ?? []) visit(child);
    if (node.content) visit(node.content);
  };
  visit(parse(html));
  return nodes;
}

const attr = (node, name) =>
  node.attrs.find((item) => item.name === name)?.value;

test("public view physically removes entire planning subtrees, including templates", () => {
  const html = renderSiteView(source, "public");
  assert.doesNotMatch(html, /[Dd]raft|data-planning-only|Nested public/);
  assert.match(html, /Confirmed.*guest detail/);
  assert.match(html, /Template shared/);
  const root = elements(html).find((node) => node.tagName === "html");
  assert.equal(attr(root, "data-site-view"), "public");
  assert.equal(attr(root, "data-response-mode"), "details");
  assert.doesNotMatch(html, /https:\/\/friedmanandsinghal.com\/private\//);
});

test("private view retains planning markers and removes public replacements", () => {
  const html = renderSiteView(source, "private");
  assert.match(html, /data-planning-only/);
  assert.match(html, /nested draft/);
  assert.match(html, /Template draft/);
  assert.doesNotMatch(
    html,
    /data-public-only|Confirmed|guest detail|Nested public/,
  );
  const nodes = elements(html);
  assert.equal(
    attr(
      nodes.find((node) => node.tagName === "html"),
      "data-site-view",
    ),
    "private",
  );
  assert.equal(
    attr(
      nodes.find((node) => attr(node, "rel") === "canonical"),
      "href",
    ),
    "https://friedmanandsinghal.com/private/",
  );
  assert.equal(
    attr(
      nodes.find((node) => attr(node, "property") === "og:url"),
      "content",
    ),
    "https://friedmanandsinghal.com/private/",
  );
  const robots = nodes.filter((node) => attr(node, "name") === "robots");
  assert.equal(robots.length, 1);
  assert.equal(attr(robots[0], "content"), "noindex, nofollow");
});

test("both views preserve shared asset paths, local anchors, and details mode", () => {
  for (const view of ["public", "private"]) {
    const html = renderSiteView(source, view);
    assert.match(html, /data-response-mode="details"/);
    assert.match(html, /href="\/src\/styles.css"/);
    assert.match(html, /src="\/src\/main.ts"/);
    assert.match(html, /href="\/wedding-weekend.ics"/);
    assert.match(html, /href="#shared"/);
    assert.match(html, /href="#i-mail"/);
    assert.match(html, /Shared &amp; unchanged/);
  }
  assert.throws(() => renderSiteView(source, "unknown"), /Unknown site view/);
});

test("public build rejects planning highlights outside planning-only content", () => {
  const draft = "<section><p><mark>Unconfirmed hotel</mark></p></section>";
  assert.throws(
    () => renderSiteView(draft, "public"),
    /Public view contains a planning highlight/,
  );
  assert.doesNotMatch(
    renderSiteView(
      draft.replace("<section>", "<section data-planning-only>"),
      "public",
    ),
    /Unconfirmed hotel/,
  );
  assert.match(renderSiteView(draft, "private"), /<mark>Unconfirmed hotel/);
});

test("the real site keeps the minimal public page separate from the full private RSVP", async () => {
  const template = await readFile(
    new URL("../index.html", import.meta.url),
    "utf8",
  );
  const publicHtml = renderSiteView(template, "public");
  const privateHtml = renderSiteView(template, "private");
  const publicNodes = elements(publicHtml);
  const privateNodes = elements(privateHtml);
  const publicRoot = publicNodes.find((node) => node.tagName === "html");
  const privateRoot = privateNodes.find((node) => node.tagName === "html");
  assert.equal(attr(publicRoot, "data-response-mode"), "details");
  assert.equal(attr(privateRoot, "data-response-mode"), "rsvp");
  assert.equal(
    publicNodes.some((node) =>
      ["header", "footer", "nav"].includes(node.tagName),
    ),
    false,
  );
  assert.equal(
    publicNodes.filter(
      (node) =>
        node.tagName === "section" && node.parentNode?.tagName === "main",
    ).length,
    2,
  );
  for (const tag of ["header", "footer", "nav"]) {
    assert.ok(privateNodes.some((node) => node.tagName === tag));
  }
  assert.equal(
    privateNodes.some((node) =>
      attr(node, "class")?.split(/\s+/).includes("header-rsvp"),
    ),
    false,
  );
  for (const id of ["guide", "story", "questions"]) {
    assert.equal(
      publicNodes.some((node) => attr(node, "id") === id),
      false,
    );
    assert.equal(
      privateNodes.some((node) => attr(node, "id") === id),
      true,
    );
  }
  assert.equal(
    attr(
      publicNodes.find((node) => attr(node, "id") === "invitation"),
      "aria-labelledby",
    ),
    "couple-names",
  );
  assert.ok(publicNodes.some((node) => attr(node, "class") === "hero-copy"));
  assert.match(publicHtml, /Celebrating our marriage/);
  assert.match(publicHtml, /Johanne &amp; Adi/);
  assert.match(publicHtml, /September 4, 2027/);
  assert.match(publicHtml, /Mabee Farm, New York/);
  assert.match(publicHtml, /Click me/);
  assert.doesNotMatch(publicHtml, /Open invitation|Open in Google Maps/);
  assert.equal(
    publicNodes.some(
      (node) => attr(node, "data-invitation-rsvp") !== undefined,
    ),
    false,
  );
  assert.match(privateHtml, /Open invitation/);
  assert.doesNotMatch(privateHtml, /Open in Google Maps/);
  assert.equal(
    privateNodes.some(
      (node) => attr(node, "data-invitation-rsvp") !== undefined,
    ),
    true,
  );
  assert.equal(
    privateNodes.filter((node) => attr(node, "data-guide") !== undefined)
      .length,
    3,
  );
  for (const nodes of [publicNodes, privateNodes]) {
    assert.ok(
      nodes.some(
        (node) =>
          attr(node, "class") === "venue-link" &&
          attr(node, "href")?.startsWith("https://www.google.com/maps/"),
      ),
    );
  }
});

test("Vite dev and built preview serve both private URL forms from the canonical template", async () => {
  const root = await mkdtemp(join(tmpdir(), "wedding-site-views-"));
  let dev;
  let builtPreview;
  try {
    await mkdir(join(root, "src"));
    await mkdir(join(root, "private"));
    await writeFile(join(root, "index.html"), source);
    await writeFile(
      join(root, "private/index.html"),
      "<!doctype html><title>Unrendered stub</title>",
    );
    await writeFile(join(root, "src/styles.css"), "body { color: black }");
    await writeFile(join(root, "src/main.ts"), "console.log('shared bundle');");
    const config = {
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [siteViews()],
    };
    dev = await createServer({
      ...config,
      server: { host: "127.0.0.1", port: 0 },
    });
    await dev.listen();
    const assertRoutes = async (origin) => {
      for (const path of ["/", "/private", "/private/", "/private?review=1"]) {
        const response = await fetch(new URL(path, origin));
        assert.equal(response.status, 200, path);
        const html = await response.text();
        const view = path === "/" ? "public" : "private";
        assert.match(html, new RegExp(`data-site-view="${view}"`), path);
        assert.match(html, /Shared &amp; unchanged/, path);
        assert.doesNotMatch(html, /Unrendered stub/, path);
        if (view === "public") assert.doesNotMatch(html, /nested draft/);
        else assert.match(html, /nested draft/);
      }
    };
    await assertRoutes(dev.resolvedUrls.local[0]);
    await dev.close();
    dev = undefined;

    await build({
      ...config,
      build: {
        rollupOptions: {
          input: {
            main: join(root, "index.html"),
            private: join(root, "private/index.html"),
          },
        },
      },
    });
    const publicHtml = await readFile(join(root, "dist/index.html"), "utf8");
    const privateHtml = await readFile(
      join(root, "dist/private/index.html"),
      "utf8",
    );
    assert.doesNotMatch(publicHtml, /nested draft|data-planning-only/);
    assert.match(privateHtml, /nested draft/);
    const script = /<script[^>]+src="([^"]+)"/;
    const stylesheet = /<link[^>]+href="([^"]+\.css)"/;
    assert.equal(publicHtml.match(script)?.[1], privateHtml.match(script)?.[1]);
    assert.match(publicHtml.match(script)?.[1] ?? "", /^\/assets\//);
    assert.equal(
      publicHtml.match(stylesheet)?.[1],
      privateHtml.match(stylesheet)?.[1],
    );
    assert.match(publicHtml.match(stylesheet)?.[1] ?? "", /^\/assets\//);
    builtPreview = await preview({
      ...config,
      preview: { host: "127.0.0.1", port: 0 },
    });
    await assertRoutes(builtPreview.resolvedUrls.local[0]);
  } finally {
    await dev?.close();
    await builtPreview?.close();
    await rm(root, { recursive: true, force: true });
  }
}, 20_000);
