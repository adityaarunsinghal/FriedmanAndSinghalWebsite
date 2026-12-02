import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parse, serialize } from "parse5";

const siteUrl = "https://friedmanandsinghal.com/";

function attribute(node, name) {
  return node.attrs?.find((item) => item.name === name)?.value;
}

function setAttribute(node, name, value) {
  const existing = node.attrs.find((item) => item.name === name);
  if (existing) existing.value = value;
  else node.attrs.push({ name, value });
}

function walk(node, visit) {
  visit(node);
  for (const child of node.childNodes ?? []) walk(child, visit);
  if (node.content) walk(node.content, visit);
}

function removeMarkedNodes(node, marker) {
  if (node.childNodes) {
    node.childNodes = node.childNodes.filter(
      (child) => attribute(child, marker) === undefined,
    );
    for (const child of node.childNodes) removeMarkedNodes(child, marker);
  }
  if (node.content) removeMarkedNodes(node.content, marker);
}

/** Render both views from the same source before Vite processes its assets. */
export function renderSiteView(source, view) {
  if (view !== "public" && view !== "private") {
    throw new Error(`Unknown site view: ${view}`);
  }
  const document = parse(source);
  removeMarkedNodes(
    document,
    view === "public" ? "data-planning-only" : "data-public-only",
  );
  const url = new URL(view === "private" ? "private/" : "", siteUrl).href;
  let head;
  walk(document, (node) => {
    if (view === "public" && node.tagName === "mark") {
      throw new Error(
        "Public view contains a planning highlight. Add data-planning-only to its draft content.",
      );
    }
    if (node.tagName === "html") {
      setAttribute(node, "data-site-view", view);
      const privateMode = attribute(node, "data-private-response-mode");
      if (view === "private" && privateMode) {
        if (!["details", "rsvp"].includes(privateMode)) {
          throw new Error(`Unknown private response mode: ${privateMode}`);
        }
        setAttribute(node, "data-response-mode", privateMode);
      }
    }
    const publicLabel = attribute(node, "data-public-labelledby");
    if (view === "public" && publicLabel) {
      setAttribute(node, "aria-labelledby", publicLabel);
    }
    if (node.tagName === "head") head = node;
    if (
      node.tagName === "link" &&
      attribute(node, "rel")?.split(/\s+/).includes("canonical")
    ) {
      setAttribute(node, "href", url);
    }
    if (node.tagName === "meta" && attribute(node, "property") === "og:url") {
      setAttribute(node, "content", url);
    }
  });
  if (view === "private") {
    head.childNodes = head.childNodes.filter(
      (node) =>
        node.tagName !== "meta" ||
        attribute(node, "name")?.toLowerCase() !== "robots",
    );
    head.childNodes.push({
      nodeName: "meta",
      tagName: "meta",
      attrs: [
        { name: "name", value: "robots" },
        { name: "content", value: "noindex, nofollow" },
      ],
      namespaceURI: "http://www.w3.org/1999/xhtml",
      childNodes: [],
      parentNode: head,
    });
  }
  return serialize(document);
}

function normalizePrivateRoute(server) {
  server.middlewares.use((request, _response, next) => {
    const [path, ...query] = (request.url ?? "").split("?");
    if (path === "/private" || path === "/private/") {
      request.url = `/private/index.html${query.length ? `?${query.join("?")}` : ""}`;
    }
    next();
  });
}

export function siteViews() {
  let root;
  return {
    name: "site-views",
    configResolved(config) {
      root = config.root;
    },
    configureServer: normalizePrivateRoute,
    configurePreviewServer: normalizePrivateRoute,
    transformIndexHtml: {
      order: "pre",
      async handler(html, context) {
        const privateView =
          context.path === "/private/index.html" ||
          context.filename === resolve(root, "private/index.html");
        const source = privateView
          ? await readFile(resolve(root, "index.html"), "utf8")
          : html;
        return renderSiteView(source, privateView ? "private" : "public");
      },
    },
  };
}
