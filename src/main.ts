import { albumPages } from "./album";
import { setupRsvp, showRsvp } from "./rsvp";

setupRsvp();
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
let albumPage = 0;
function turnPage(direction: number) {
  albumPage = (albumPage + direction + albumPages.length) % albumPages.length;
  const page = albumPages[albumPage];
  const image = document.querySelector<HTMLImageElement>("#album-image");
  const count = document.querySelector("#album-count");
  const caption = document.querySelector("#album-title");
  const date = document.querySelector("#album-date");
  if (date) {
    date.textContent = page?.date ?? "";
  }
  if (!page || !image || !count || !caption) return;
  image.src = page.image;
  image.alt = page.alt;
  caption.textContent = page.title;
  if (photoPicker?.open && thumbnails) {
    Array.from(thumbnails.children).forEach((button, index) => {
      button.setAttribute("aria-current", String(index === albumPage));
    });
  }
  count.textContent = `${albumPage + 1} of ${albumPages.length}`;
}
document
  .querySelector("#next-page")
  ?.addEventListener("click", () => turnPage(1));
document
  .querySelector("#previous-page")
  ?.addEventListener("click", () => turnPage(-1));

const albumFrame = document.querySelector<HTMLImageElement>("#album-image");
let touchOrigin: { x: number; y: number } | undefined;
albumFrame?.addEventListener(
  "touchstart",
  (event) => {
    const point = event.touches.length === 1 ? event.touches.item(0) : null;
    touchOrigin = point ? { x: point.clientX, y: point.clientY } : undefined;
  },
  { passive: true },
);
albumFrame?.addEventListener("touchcancel", () => {
  touchOrigin = undefined;
});
albumFrame?.addEventListener(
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
turnPage(0);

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
        turnPage(index - albumPage);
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
