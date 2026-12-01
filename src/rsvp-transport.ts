const editKey = "fas.rsvp.edit.v1";
let pageToken: string | undefined;

function newToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

async function getIdentity(signal: AbortSignal) {
  function readOrCreate() {
    const existing = localStorage.getItem(editKey);
    if (existing && /^[a-f0-9]{64}$/.test(existing)) return existing;
    const token = newToken();
    localStorage.setItem(editKey, token);
    return token;
  }
  try {
    // The first two tabs opened together should share one household.
    const token = navigator.locks
      ? await navigator.locks.request(editKey, { signal }, readOrCreate)
      : readOrCreate();
    return { token, sessionOnly: false };
  } catch {
    pageToken ??= newToken();
    return { token: pageToken, sessionOnly: true };
  }
}

function trustedBridgeOrigin(origin: string) {
  return (
    origin === "https://script.google.com" ||
    /^https:\/\/(?:[a-z0-9-]+-)?script\.googleusercontent\.com$/.test(origin)
  );
}

function belongsToFrame(source: Window, frame: HTMLIFrameElement) {
  // HtmlService places our script inside a Google-owned wrapper. Window.parent
  // is readable across origins, including when the intermediate DOM is private.
  let ancestor = source;
  while (ancestor !== window) {
    if (ancestor === frame.contentWindow) return true;
    if (!ancestor.parent || ancestor.parent === ancestor) return false;
    ancestor = ancestor.parent;
  }
  return false;
}

type Save = { reply: unknown; etag: string };
type Pending = {
  send: (source: Window, origin: string) => void;
  finish: (response: Response) => void;
};

export function hostedRsvp(url: string, lifetime: AbortSignal) {
  const identity = getIdentity(
    AbortSignal.any([lifetime, AbortSignal.timeout(30000)]),
  );
  const pending = new Map<string, Pending>();
  let frame: HTMLIFrameElement | undefined;
  let channel = "";
  let bridge: { source: Window; origin: string } | undefined;
  let lastSave: { body: string; requestId: string } | undefined;

  function disconnect() {
    frame?.remove();
    frame = undefined;
    bridge = undefined;
  }

  function connect() {
    if (frame) return;
    const endpoint = new URL(url);
    if (endpoint.origin !== "https://script.google.com")
      throw new Error("Invalid RSVP service");
    channel = crypto.randomUUID();
    endpoint.searchParams.set("origin", window.location.origin);
    endpoint.searchParams.set("channel", channel);
    frame = document.createElement("iframe");
    // Keep Google's public endpoint independent of the guest's signed-in
    // accounts. Multi-account Chrome otherwise redirects to a broken /u/N URL.
    // This applies only to the embedded service, not the guest's Google tabs.
    frame.setAttribute("credentialless", "");
    frame.hidden = true;
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.title = "RSVP service";
    frame.src = endpoint.href;
    document.body.append(frame);
  }

  window.addEventListener(
    "message",
    (event: MessageEvent) => {
      const data = event.data;
      if (
        !frame ||
        !data ||
        data.channel !== channel ||
        !event.source ||
        !trustedBridgeOrigin(event.origin)
      )
        return;
      const source = event.source as Window;
      if (data.type === "rsvp-ready") {
        if (bridge || !belongsToFrame(source, frame)) return;
        bridge = { source, origin: event.origin };
        for (const task of pending.values()) task.send(source, event.origin);
        return;
      }
      if (
        data.type !== "rsvp-result" ||
        source !== bridge?.source ||
        event.origin !== bridge.origin ||
        !Number.isInteger(data.status) ||
        data.status < 200 ||
        data.status > 599
      )
        return;
      const task = pending.get(data.requestId);
      if (!task) return;
      const headers = new Headers({ "Content-Type": "application/json" });
      if (typeof data.etag === "string") headers.set("ETag", data.etag);
      task.finish(
        new Response(JSON.stringify({ reply: data.reply, error: data.error }), {
          status: data.status,
          headers,
        }),
      );
    },
    { signal: lifetime },
  );
  lifetime.addEventListener("abort", disconnect, { once: true });

  async function request(signal: AbortSignal, save?: Save) {
    signal = AbortSignal.any([signal, lifetime]);
    const { token } = await identity;
    signal.throwIfAborted();
    connect();
    let requestId: string = crypto.randomUUID();
    if (save) {
      // A lost acknowledgement can be retried without recording a second save.
      const body = JSON.stringify(save);
      if (lastSave?.body === body) requestId = lastSave.requestId;
      lastSave = { body, requestId };
    }
    return new Promise<Response>((resolve, reject) => {
      function cleanUp() {
        pending.delete(requestId);
        signal.removeEventListener("abort", abort);
      }
      function abort() {
        cleanUp();
        // Shared reads survive modal closes. A genuine timeout should still
        // reconnect a broken bridge on retry, including a lost save response.
        if (!pending.size) disconnect();
        reject(signal.reason);
      }
      const task: Pending = {
        send(source, origin) {
          source.postMessage(
            {
              type: save ? "rsvp-save" : "rsvp-read",
              channel,
              requestId,
              token,
              ...save,
            },
            origin,
          );
        },
        finish(response) {
          cleanUp();
          if (save && response.ok) lastSave = undefined;
          resolve(response);
        },
      };
      pending.set(requestId, task);
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) {
        abort();
        return;
      }
      if (bridge) task.send(bridge.source, bridge.origin);
    });
  }

  return {
    sessionOnly: identity.then((value) => value.sessionOnly),
    request,
  };
}
