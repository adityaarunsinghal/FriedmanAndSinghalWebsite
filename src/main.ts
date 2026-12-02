import { albumPages, createAlbumNavigation } from "./album";
import { setupRsvp, showRsvp } from "./rsvp";

setupRsvp();

document.addEventListener("click", (event) => {
  if (!(event.target instanceof Element)) return;
  for (const menu of document.querySelectorAll<HTMLDetailsElement>(
    ".calendar-menu[open]",
  )) {
    // Leave provider links to the browser. In Safari, closing a focused
    // disclosure during the gesture can cancel a popup or download.
    if (!menu.contains(event.target)) {
      menu.open = false;
    }
  }
});
document.addEventListener(
  "keydown",
  (event) => {
    if (event.key !== "Escape" || !(event.target instanceof Element)) return;
    const menu =
      event.target.closest<HTMLDetailsElement>(".calendar-menu[open]") ??
      event.target
        .closest("dialog")
        ?.querySelector<HTMLDetailsElement>(".calendar-menu[open]");
    if (!menu) return;
    event.preventDefault();
    event.stopPropagation();
    menu.open = false;
    menu.querySelector("summary")?.focus();
  },
  { capture: true },
);

const motion = matchMedia("(prefers-reduced-motion: reduce)");
const hero = document.querySelector<HTMLElement>(".hero");
const stationery = document.querySelector<HTMLButtonElement>(".stationery");
const letter = document.querySelector<HTMLDialogElement>("#invitation-dialog");
const menuButton = document.querySelector<HTMLButtonElement>(".menu-toggle");
const mobileMenu = document.querySelector<HTMLElement>("#mobile-menu");
const cards = Array.from(
  document.querySelectorAll<HTMLButtonElement>("[data-guide]"),
);
const guide = document.querySelector<HTMLElement>("#guide");
let letterOpener: HTMLElement | undefined;
let openingTimer: number | undefined;

function butterflies(origin: Element, count = 3) {
  if (motion.matches) return;
  const bounds = origin.getBoundingClientRect();
  const x = bounds.left + bounds.width * 0.55;
  const y = bounds.top + bounds.height * 0.45;
  const layer = document.createElement("div");
  layer.className = "flight-layer";
  layer.setAttribute("aria-hidden", "true");
  document.body.append(layer);
  const flights: Promise<Animation>[] = [];
  for (let index = 0; index < count; index++) {
    const insect = document.createElement("span");
    insect.className = "flying-butterfly";
    const size = 24 + index * 7;
    insect.style.width = `${size}px`;
    const wings = document.createElement("img");
    wings.src = "/art/butterfly.webp";
    wings.alt = "";
    insect.append(wings);
    layer.append(insect);
    const direction = index % 2 === 0 ? 1 : -1;
    const fly = (dx: number, dy: number, rotation: number, scale: number) =>
      `translate(${x + dx * direction}px, ${y + dy}px) rotate(${rotation * direction}deg) scale(${scale})`;
    const animation = insect.animate(
      [
        { transform: fly(0, 0, -25, 0.2), opacity: 0 },
        { transform: fly(28, -25, 9, 1), opacity: 1, offset: 0.22 },
        {
          transform: fly(75 + index * 17, -63, -14, 1),
          opacity: 1,
          offset: 0.56,
        },
        {
          transform: fly(110 + index * 29, -146 + index * 9, 20, 0.65),
          opacity: 0,
        },
      ],
      {
        duration: 1350 + index * 230,
        delay: index * 40,
        fill: "both",
        easing: "ease-out",
      },
    );
    flights.push(animation.finished);
  }
  void Promise.allSettled(flights).then(() => layer.remove());
}

if (!motion.matches && hero) {
  hero.classList.add("hero-reveal");
  window.setTimeout(() => hero.classList.remove("hero-reveal"), 1650);
}
function closeMenu() {
  if (!menuButton || !mobileMenu) return;
  mobileMenu.hidden = true;
  menuButton.setAttribute("aria-expanded", "false");
  menuButton.setAttribute("aria-label", "Open navigation");
}
menuButton?.addEventListener("click", () => {
  if (!mobileMenu) return;
  if (!mobileMenu.hidden) return closeMenu();
  mobileMenu.hidden = false;
  menuButton.setAttribute("aria-expanded", "true");
  menuButton.setAttribute("aria-label", "Close navigation");
});
document.addEventListener("click", (event) => {
  if (
    event.target instanceof Element &&
    !event.target.closest("#mobile-menu, .menu-toggle")
  )
    closeMenu();
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || mobileMenu?.hidden !== false) return;
  closeMenu();
  menuButton?.focus();
});
matchMedia("(min-width: 811px)").addEventListener("change", closeMenu);

function displayGuide(id: string) {
  for (const card of cards) {
    const active = card.id === id;
    card.setAttribute("aria-expanded", String(active));
    const panel = document.getElementById(`${card.id}-panel`);
    if (panel) panel.hidden = !active;
  }
  for (const link of document.querySelectorAll<HTMLAnchorElement>("nav a")) {
    if (link.hash === `#${id}`) link.setAttribute("aria-current", "true");
    else link.removeAttribute("aria-current");
  }
}
function syncLocation() {
  const id = location.hash.slice(1);
  displayGuide(id);
  document
    .getElementById(id)
    ?.scrollIntoView({ block: "start", behavior: "instant" });
}
for (const card of cards) {
  card.addEventListener("click", () => {
    const open = card.getAttribute("aria-expanded") !== "true";
    const id = open ? card.id : "guide";
    const top = card.getBoundingClientRect().top;
    history.pushState(null, "", `#${id}`);
    displayGuide(id);
    card.focus({ preventScroll: true });
    // Keep the tapped card under the finger when a taller panel above it closes.
    window.scrollBy({
      top: card.getBoundingClientRect().top - top,
      behavior: "instant",
    });
    if (open) butterflies(card.querySelector(".card-action") ?? card);
  });
}
for (const link of document.querySelectorAll<HTMLAnchorElement>(
  'a[href^="#"]',
)) {
  const target = document.getElementById(link.hash.slice(1));
  if (!target) continue;
  link.addEventListener("click", (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    closeMenu();
    displayGuide(target.id);
    if (location.hash !== link.hash) history.pushState(null, "", link.hash);
    target.scrollIntoView({
      block: "start",
      behavior: motion.matches ? "instant" : "smooth",
    });
    if (target.matches("[data-guide]")) target.focus({ preventScroll: true });
    else {
      target.tabIndex = -1;
      target.focus({ preventScroll: true });
    }
  });
}
window.addEventListener("popstate", syncLocation);
window.addEventListener("hashchange", syncLocation);
if (location.hash) syncLocation();

document.addEventListener("keydown", (event) => {
  if (
    event.key !== "Escape" ||
    document.querySelector("dialog[open]") ||
    (document.activeElement !== document.body &&
      !guide?.contains(document.activeElement))
  )
    return;
  const open = cards.find(
    (card) => card.getAttribute("aria-expanded") === "true",
  );
  if (!open) return;
  displayGuide("guide");
  history.replaceState(null, "", "#guide");
  open.focus();
});
for (const item of document.querySelectorAll<HTMLDetailsElement>(
  ".faqs details",
)) {
  item.addEventListener("toggle", () => {
    if (item.open) butterflies(item.querySelector("summary") ?? item, 1);
  });
}
for (const opener of document.querySelectorAll<HTMLElement>(
  "[data-open-invitation]",
)) {
  opener.addEventListener("click", () => {
    if (!letter || letter.open || openingTimer !== undefined) return;
    letterOpener = opener;
    hero?.classList.remove("hero-reveal");
    stationery?.classList.add("is-opening");
    if (stationery) butterflies(stationery, 4);
    const reveal = () => {
      openingTimer = undefined;
      if (!document.querySelector("dialog[open]")) letter.showModal();
      stationery?.classList.remove("is-opening");
    };
    if (motion.matches) reveal();
    else openingTimer = window.setTimeout(reveal, 620);
  });
}
letter
  ?.querySelector("[data-close-invitation]")
  ?.addEventListener("click", () => letter.close());
letter?.addEventListener("click", (event) => {
  if (event.target === letter) letter.close();
});
letter?.addEventListener("close", () => {
  if (!document.querySelector("dialog[open]"))
    letterOpener?.focus({ preventScroll: true });
});
letter
  ?.querySelector("[data-invitation-rsvp]")
  ?.addEventListener("click", () => {
    letter.close();
    if (letterOpener) showRsvp(letterOpener);
  });

const photoPicker = document.querySelector<HTMLDetailsElement>(".album-picker");
const thumbnails = document.querySelector<HTMLElement>(".album-thumbs");
let albumFrame = document.querySelector<HTMLImageElement>("#album-image");
const albumFigure = albumFrame?.closest("figure");
const albumCount = document.querySelector("#album-count");
const albumCaption = document.querySelector("#album-title");
const albumDate = document.querySelector("#album-date");
const albumStatus = document.createElement("p");
albumStatus.className = "panel-intro";
albumStatus.setAttribute("role", "status");
albumStatus.hidden = true;
const retryPhoto = document.createElement("button");
retryPhoto.type = "button";
retryPhoto.className = "text-link album-retry";
retryPhoto.textContent = "Try again";
retryPhoto.hidden = true;
photoPicker?.before(albumStatus, retryPhoto);
let albumPage = 0;
let failedPage = 0;
const albumImages = new Map<number, Promise<HTMLImageElement>>();
function loadAlbumImage(index: number) {
  const cached = albumImages.get(index);
  if (cached) return cached;
  const ready = (async () => {
    const page = albumPages[index];
    const image = albumFrame?.cloneNode(false) as HTMLImageElement | undefined;
    if (!page || !image) throw new Error("Album image unavailable");
    image.loading = "eager";
    image.alt = page.alt;
    image.src = page.image;
    // Swap the decoded element itself, so metadata never precedes its pixels.
    await image.decode();
    return image;
  })();
  albumImages.set(index, ready);
  void ready.catch(() => {
    if (albumImages.get(index) === ready) albumImages.delete(index);
  });
  return ready;
}
function warmAlbumNeighbors(index: number) {
  const previous = (index - 1 + albumPages.length) % albumPages.length;
  const next = (index + 1) % albumPages.length;
  for (const cached of albumImages.keys()) {
    if (![index, previous, next].includes(cached)) albumImages.delete(cached);
  }
  for (const neighbor of [previous, next]) {
    void loadAlbumImage(neighbor).catch(() => {
      // A failed speculative load is retried when the photo is requested.
    });
  }
}
const albumNavigation = createAlbumNavigation({
  length: albumPages.length,
  load: loadAlbumImage,
  pending() {
    albumFigure?.setAttribute("aria-busy", "true");
    albumStatus.textContent = "Loading photo…";
    albumStatus.hidden = false;
    if (document.activeElement === retryPhoto)
      document
        .querySelector<HTMLButtonElement>("#next-page")
        ?.focus({ preventScroll: true });
    retryPhoto.hidden = true;
  },
  show(index, image) {
    const page = albumPages[index];
    if (!page || !albumFrame || !albumCount || !albumCaption) return;
    if (image !== albumFrame) albumFrame.replaceWith(image);
    albumFrame = image;
    albumPage = index;
    albumCaption.textContent = page.title;
    if (albumDate) albumDate.textContent = page.date;
    albumCount.textContent = `${index + 1} of ${albumPages.length}`;
    Array.from(thumbnails?.children ?? []).forEach((button, position) => {
      button.setAttribute("aria-current", String(position === index));
    });
    albumFigure?.setAttribute("aria-busy", "false");
    albumStatus.hidden = true;
    retryPhoto.hidden = true;
    warmAlbumNeighbors(index);
  },
  failed(index) {
    failedPage = index;
    albumFigure?.setAttribute("aria-busy", "false");
    albumStatus.textContent = "That photo couldn’t be loaded.";
    albumStatus.hidden = false;
    retryPhoto.hidden = false;
  },
});
function turnPage(direction: number) {
  void albumNavigation.turn(direction);
}
retryPhoto.addEventListener("click", () => {
  void albumNavigation.select(failedPage);
});
document
  .querySelector("#next-page")
  ?.addEventListener("click", () => turnPage(1));
document
  .querySelector("#previous-page")
  ?.addEventListener("click", () => turnPage(-1));

let touchOrigin: { x: number; y: number } | undefined;
albumFigure?.addEventListener(
  "touchstart",
  (event) => {
    const onPhoto =
      event.target instanceof Element && event.target.closest("#album-image");
    const point =
      onPhoto && event.touches.length === 1 ? event.touches.item(0) : null;
    touchOrigin = point ? { x: point.clientX, y: point.clientY } : undefined;
  },
  { passive: true },
);
albumFigure?.addEventListener("touchcancel", () => {
  touchOrigin = undefined;
});
albumFigure?.addEventListener(
  "touchend",
  (event) => {
    const origin = touchOrigin;
    touchOrigin = undefined;
    const point = event.changedTouches.item(0);
    if (!origin || !point || event.touches.length) return;
    const dx = point.clientX - origin.x;
    const dy = point.clientY - origin.y;
    if (Math.abs(dx) > 45 && Math.abs(dx) > 1.5 * Math.abs(dy))
      turnPage(dx < 0 ? 1 : -1);
  },
  { passive: true },
);
if (albumFrame) turnPage(0);

photoPicker?.addEventListener("toggle", () => {
  if (!photoPicker.open || !thumbnails) return;
  if (!thumbnails.children.length) {
    albumPages.forEach((page, index) => {
      const choose = document.createElement("button");
      choose.type = "button";
      choose.setAttribute("aria-label", `Photo ${index + 1}. ${page.title}`);
      const thumb = document.createElement("img");
      thumb.loading = "lazy";
      thumb.alt = "";
      thumb.src = page.image;
      choose.append(thumb);
      choose.addEventListener("click", () => {
        void albumNavigation.select(index);
        photoPicker.open = false;
        photoPicker.querySelector("summary")?.focus({ preventScroll: true });
        if (matchMedia("(max-width: 560px)").matches)
          albumFrame?.scrollIntoView({ block: "start" });
      });
      thumbnails.append(choose);
    });
  }
  Array.from(thumbnails.children).forEach((button, index) => {
    button.setAttribute("aria-current", String(index === albumPage));
  });
});

// Print the guest questions in full, then restore the reader's disclosure choices.
let printOpened: HTMLDetailsElement[] = [];
window.addEventListener("beforeprint", () => {
  for (const detail of document.querySelectorAll<HTMLDetailsElement>(
    ".guest-notes details:not([open])",
  )) {
    printOpened.push(detail);
    detail.open = true;
  }
});
window.addEventListener("afterprint", () => {
  for (const detail of printOpened) detail.open = false;
  printOpened = [];
});
