import "./rsvp.css";
import {
  type CountryCode,
  parsePhoneNumberFromString,
} from "libphonenumber-js/max";
import {
  addressRules,
  formatAddress_,
  type MailingAddress,
  normalizeAddress_,
} from "./address";
import { replyCache } from "./rsvp-cache";
import { hostedRsvp } from "./rsvp-transport";

type ResponseMode = "details" | "rsvp";
type Attendance = "attending" | "declining" | "unsure";
type HotelNeeded = "yes" | "no" | "unsure";

type Guest = {
  name: string;
  attendance: Attendance;
  hotelNeeded?: HotelNeeded;
  dietaryNotes: string;
  // Retain the original choice when editing a reply from the old menu.
  meal?: "no-preference" | "vegetarian" | "vegan";
};

type Contact = {
  email: string;
  phone: string;
  mailingAddress: string;
  address?: MailingAddress;
};

type Reply = {
  schemaVersion?: 2;
  stage?: ResponseMode;
  guests: Guest[];
  contact: Contact;
};

function isGuest(value: unknown, stage: ResponseMode): value is Guest {
  if (!value || typeof value !== "object") return false;
  const guest = value as Partial<Guest>;
  return (
    typeof guest.name === "string" &&
    (guest.attendance === "attending" ||
      guest.attendance === "declining" ||
      (stage === "details" && guest.attendance === "unsure")) &&
    (guest.hotelNeeded === undefined ||
      guest.hotelNeeded === "yes" ||
      guest.hotelNeeded === "no" ||
      guest.hotelNeeded === "unsure") &&
    typeof guest.dietaryNotes === "string"
  );
}

function isContact(value: unknown): value is Contact {
  if (!value || typeof value !== "object") return false;
  const contact = value as Partial<Contact>;
  return (
    typeof contact.email === "string" &&
    typeof contact.phone === "string" &&
    typeof contact.mailingAddress === "string" &&
    (contact.address === undefined ||
      (contact.address !== null &&
        typeof contact.address === "object" &&
        ["country", "street", "city", "region", "postalCode"].every(
          (key) =>
            typeof contact.address?.[key as keyof MailingAddress] === "string",
        )))
  );
}

async function readResult(response: Response) {
  if (!response.ok) throw new Error("Reply request failed");
  const etag = response.headers.get("ETag");
  const { reply } = await response.json();
  if (
    !etag ||
    (reply !== null &&
      (!Array.isArray(reply?.guests) ||
        (reply.schemaVersion !== undefined && reply.schemaVersion !== 2) ||
        (reply.stage !== undefined &&
          reply.stage !== "details" &&
          reply.stage !== "rsvp") ||
        reply.guests.length < 1 ||
        reply.guests.length > 12 ||
        !reply.guests.every((guest: unknown) =>
          isGuest(guest, reply.stage ?? "rsvp"),
        ) ||
        !isContact(reply.contact)))
  ) {
    throw new Error("Invalid reply");
  }
  return { etag, reply: reply as Reply | null };
}

function rsvpMode() {
  const familyCopy =
    document.documentElement.dataset.familyReview === "offline";
  const responderUrl = import.meta.env.VITE_RSVP_URL?.trim();
  return {
    responseMode:
      document.documentElement.dataset.responseMode === "details"
        ? ("details" as const)
        : ("rsvp" as const),
    familyCopy,
    responderUrl,
    offlineReview:
      familyCopy || (import.meta.env.MODE === "pages" && !responderUrl),
  };
}

function createService(responderUrl?: string) {
  const lifetime = new AbortController();
  const hosted = responderUrl
    ? hostedRsvp(responderUrl, lifetime.signal)
    : undefined;
  const signal = () =>
    AbortSignal.any([
      lifetime.signal,
      AbortSignal.timeout(hosted ? 30000 : 15000),
    ]);
  const cache = replyCache(async () =>
    readResult(
      hosted
        ? await hosted.request(signal())
        : await fetch("/api/rsvp", { cache: "no-store", signal: signal() }),
    ),
  );
  const service = {
    hosted,
    signal,
    cache,
    editInstructions: "You can return in this browser to update it.",
  };
  if (hosted) {
    void hosted.sessionOnly.then((sessionOnly) => {
      if (sessionOnly) {
        service.editInstructions =
          "Your browser has disabled storage. Keep this page open to make changes.";
      }
    });
  }
  window.addEventListener(
    "pagehide",
    (event) => {
      if (!event.persisted) lifetime.abort();
    },
    { signal: lifetime.signal },
  );
  if (import.meta.hot) import.meta.hot.dispose(() => lifetime.abort());
  return service;
}

let pageService: ReturnType<typeof createService> | undefined;

function getService() {
  const { offlineReview, responderUrl } = rsvpMode();
  if (offlineReview) return undefined;
  pageService ??= createService(responderUrl);
  return pageService;
}

function warmReply() {
  const service = getService();
  if (service && !service.cache.fresh) {
    void service.cache.refresh().catch(() => {
      // Opening the card still provides the normal retry action.
    });
  }
}

function element<T extends HTMLElement>(parent: ParentNode, selector: string) {
  const match = parent.querySelector<T>(selector);
  if (!match) throw new Error(`Missing RSVP element ${selector}`);
  return match;
}

function contactFields(container: HTMLElement, detailsMode: boolean) {
  container.innerHTML = `
    <legend>Household contact details <small class="rsvp-contact-optional"${detailsMode ? " hidden" : ""}>(optional)</small></legend>
    <p>Share one set of contact details for your household.</p>
    <label class="rsvp-field"><span>Email address</span>
      <input name="email" type="email" autocomplete="section-household email" maxlength="254" ${detailsMode ? "required" : ""} />
    </label>
    <label class="rsvp-field"><span>Phone number</span>
      <input name="phone" type="tel" autocomplete="section-household tel" inputmode="tel" maxlength="60" ${detailsMode ? "required" : ""} />
    </label>
    <label class="rsvp-field rsvp-legacy-address"><span>Mailing address</span>
      <textarea name="mailingAddress" rows="3" autocomplete="section-household street-address" maxlength="500"></textarea>
    </label>
    <fieldset class="rsvp-address">
      <legend>Mailing address</legend>
      <div class="rsvp-previous-address" hidden>
        <p>Previously saved address</p>
        <p class="rsvp-previous-value"></p>
        <p>Please check the street address below and complete the remaining fields.</p>
      </div>
      <label class="rsvp-field"><span>Country</span>
        <select name="addressCountry" autocomplete="section-household country">
          <option value="">Select country</option>
        </select>
      </label>
      <label class="rsvp-field"><span>Street address</span>
        <textarea name="addressStreet" rows="3" autocomplete="section-household street-address" maxlength="300"></textarea>
      </label>
      <label class="rsvp-field" data-address-field="C"><span>City</span>
        <input name="addressCity" autocomplete="section-household address-level2" maxlength="100" />
      </label>
      <label class="rsvp-field" data-address-field="S"><span>State / province / region</span>
        <input name="addressRegion" autocomplete="section-household address-level1" maxlength="100" />
      </label>
      <label class="rsvp-field" data-address-field="Z"><span>Postal code</span>
        <input name="addressPostalCode" autocomplete="section-household postal-code" maxlength="32" autocapitalize="characters" />
      </label>
    </fieldset>`;
  const email = element<HTMLInputElement>(container, '[name="email"]');
  const phone = element<HTMLInputElement>(container, '[name="phone"]');
  const legacyLabel = element(container, ".rsvp-legacy-address");
  const legacy = element<HTMLTextAreaElement>(legacyLabel, "textarea");
  const structured = element<HTMLFieldSetElement>(container, ".rsvp-address");
  const previous = element(container, ".rsvp-previous-address");
  const country = element<HTMLSelectElement>(
    container,
    '[name="addressCountry"]',
  );
  const street = element<HTMLTextAreaElement>(
    container,
    '[name="addressStreet"]',
  );
  const city = element<HTMLInputElement>(container, '[name="addressCity"]');
  const region = element<HTMLInputElement>(container, '[name="addressRegion"]');
  const postalCode = element<HTMLInputElement>(
    container,
    '[name="addressPostalCode"]',
  );
  const inputs = { A: street, C: city, S: region, Z: postalCode };
  let useStructured = detailsMode;
  let contactRequired = detailsMode;
  let loadedCountry = "";
  let legacyStreetSeed = "";
  const primaryCountries = ["US", "IN", "DK"];
  function countryChoices(expanded: boolean, selected = "") {
    country.replaceChildren(new Option("Select country", ""));
    const codes = expanded
      ? [
          ...primaryCountries,
          ...Object.keys(addressRules)
            .filter((code) => !primaryCountries.includes(code))
            .sort((a, b) =>
              (addressRules[a]?.name ?? a).localeCompare(
                addressRules[b]?.name ?? b,
              ),
            ),
        ]
      : primaryCountries;
    for (const code of codes) {
      country.add(new Option(addressRules[code]?.name ?? code, code));
    }
    if (!expanded) country.add(new Option("Other", "other"));
    country.value = selected;
  }
  countryChoices(false);
  function addressRequired() {
    return (
      contactRequired ||
      Object.values(inputs).some(
        (input) =>
          addressParticipates(input) &&
          input.value.trim() &&
          (input !== street || input.value.trim() !== legacyStreetSeed),
      )
    );
  }
  function syncAddress() {
    const rule = addressRules[country.value];
    const required = useStructured && addressRequired();
    country.required = required;
    structured.hidden = !useStructured;
    structured.disabled = !useStructured;
    legacyLabel.hidden = useStructured;
    legacy.disabled = useStructured;
    for (const [token, input] of Object.entries(inputs)) {
      const label = input.closest<HTMLElement>("label");
      const visible =
        token === "A" ||
        (detailsMode
          ? (rule?.require ?? "").includes(token)
          : !rule || (rule.fmt ?? "%A%n%C %S %Z").includes(`%${token}`));
      if (label) label.hidden = !visible;
      input.required =
        required &&
        visible &&
        (token === "A" || (rule?.require ?? "A").includes(token));
      input.setCustomValidity("");
    }
    const regionNames: Record<string, string> = {
      state: "State",
      province: "Province",
      county: "County",
      district: "District",
      prefecture: "Prefecture",
      emirate: "Emirate",
      area: "Area",
      island: "Island",
    };
    element(container, '[data-address-field="S"] > span').textContent =
      regionNames[rule?.state_name_type ?? ""] ?? "State / province / region";
    element(container, '[data-address-field="Z"] > span').textContent =
      rule?.zip_name_type === "zip"
        ? "ZIP code"
        : rule?.zip_name_type === "pin"
          ? "PIN code"
          : "Postal code";
    element(container, '[data-address-field="C"] > span').textContent =
      rule?.locality_name_type === "post_town" ? "Post town" : "City";
  }
  function validatePhone(format = false) {
    const value = phone.value.trim();
    phone.setCustomValidity("");
    if (!value) return;
    if (!useStructured && !country.value) {
      // Older optional replies have no country context for their local number.
      if (!/\d/.test(value)) phone.setCustomValidity("Enter a phone number.");
      return;
    }
    // Let country metadata recognize its own dialing prefix (011, 0011, etc.)
    // before trying the common 00 form without a country context.
    let parsed = parsePhoneNumberFromString(value, {
      defaultCountry: country.value
        ? (country.value as CountryCode)
        : undefined,
      extract: false,
    });
    if (!parsed?.isValid() && value.startsWith("00")) {
      parsed = parsePhoneNumberFromString(`+${value.slice(2)}`, {
        extract: false,
      });
    }
    let international = value.startsWith("+") || value.startsWith("00");
    if (parsed?.isValid()) {
      const rawDigits = value.replace(/\D/g, "");
      const dialingDigits = parsed.ext
        ? rawDigits.slice(0, -parsed.ext.length)
        : rawDigits;
      const internationalDigits = `${parsed.countryCallingCode}${parsed.nationalNumber}`;
      const dialingPrefix = dialingDigits.slice(0, -internationalDigits.length);
      international ||=
        dialingDigits.endsWith(internationalDigits) &&
        /^0\d*$/.test(dialingPrefix);
    }
    if (!parsed?.isValid()) {
      phone.setCustomValidity(
        !international && !country.value
          ? "Select your address country or include a phone country code, such as +44."
          : "Enter a valid phone number, including its country code if needed.",
      );
    } else if (format) {
      phone.value = international
        ? parsed.formatInternational()
        : parsed.formatNational();
    }
  }
  function addressError(
    input: HTMLInputElement | HTMLTextAreaElement,
    message: string,
  ) {
    const label = input.closest<HTMLElement>("label");
    if (label) label.hidden = false;
    input.setCustomValidity(message);
  }
  function addressParticipates(input: HTMLInputElement | HTMLTextAreaElement) {
    // Keep dormant input values for switching back, without carrying one
    // country's optional components into a different country's saved address.
    return (
      (loadedCountry !== "" && country.value === loadedCountry) ||
      !input.closest<HTMLElement>("label")?.hidden
    );
  }
  function validateAddress() {
    syncAddress();
    if (!useStructured || !addressRequired()) return;
    for (const input of Object.values(inputs)) {
      if (!addressParticipates(input)) continue;
      if (input.required && !input.value.trim())
        addressError(input, "Please complete this address field.");
      else if (input.value.trim().length > input.maxLength)
        addressError(input, `Use no more than ${input.maxLength} characters.`);
      else if (
        Array.from(input.value).some((character) => {
          const code = character.charCodeAt(0);
          return (
            code === 127 ||
            (code < 32 && !(input === street && (code === 9 || code === 10)))
          );
        })
      )
        addressError(input, "Remove unsupported characters from this field.");
    }
    const zip = addressRules[country.value]?.zip;
    if (zip && addressParticipates(postalCode) && postalCode.value.trim()) {
      if (!new RegExp(`^(?:${zip})$`, "i").test(postalCode.value.trim()))
        addressError(postalCode, "Enter a valid postal code for this country.");
    }
    if (
      country.validity.valid &&
      Object.values(inputs).every(
        (input) => !addressParticipates(input) || input.validity.valid,
      )
    ) {
      try {
        normalizeAddress_(draftAddress());
      } catch (error) {
        addressError(
          street,
          error instanceof Error
            ? error.message
            : "Check your mailing address.",
        );
      }
    }
  }
  function draftAddress(): MailingAddress {
    return {
      country: country.value,
      street: street.value.trim(),
      city: addressParticipates(city) ? city.value.trim() : "",
      region: addressParticipates(region) ? region.value.trim() : "",
      postalCode: addressParticipates(postalCode)
        ? postalCode.value.trim()
        : "",
    };
  }
  country.addEventListener("change", () => {
    if (country.value === "other") {
      countryChoices(true);
      country.focus();
      // Reopen the same native control when the browser permits it.
      try {
        country.showPicker();
      } catch {
        // The focused select remains usable on browsers without showPicker.
      }
    }
    syncAddress();
    validatePhone();
  });
  phone.addEventListener("blur", () => validatePhone(true));
  postalCode.addEventListener("blur", validateAddress);
  for (const input of [email, phone, street, city, region, postalCode]) {
    input.addEventListener("input", () => input.setCustomValidity(""));
  }
  return {
    setRequired(required: boolean) {
      contactRequired = detailsMode && required;
      email.required = contactRequired;
      phone.required = contactRequired;
      element(container, ".rsvp-contact-optional").hidden = contactRequired;
      syncAddress();
    },
    load(contact?: Contact) {
      email.value = contact?.email ?? "";
      phone.value = contact?.phone ?? "";
      phone.setCustomValidity("");
      legacy.value = contact?.mailingAddress ?? "";
      useStructured = detailsMode || Boolean(contact?.address);
      previous.hidden =
        !detailsMode || Boolean(contact?.address) || !contact?.mailingAddress;
      element(previous, ".rsvp-previous-value").textContent =
        contact?.mailingAddress ?? "";
      loadedCountry = contact?.address?.country ?? "";
      countryChoices(
        Boolean(loadedCountry && !primaryCountries.includes(loadedCountry)),
        loadedCountry,
      );
      street.value =
        contact?.address?.street ??
        (detailsMode ? (contact?.mailingAddress ?? "") : "");
      legacyStreetSeed = contact?.address ? "" : street.value.trim();
      city.value = contact?.address?.city ?? "";
      region.value = contact?.address?.region ?? "";
      postalCode.value = contact?.address?.postalCode ?? "";
      syncAddress();
    },
    validate() {
      email.value = email.value.trim();
      validateAddress();
      validatePhone(true);
    },
    value(): Contact {
      const contact: Contact = {
        email: email.value.trim(),
        phone: phone.value.trim(),
        mailingAddress: legacy.value.trim(),
      };
      if (useStructured && addressRequired()) {
        const address = normalizeAddress_(draftAddress());
        contact.address = address;
        contact.mailingAddress = formatAddress_(address);
      }
      return contact;
    },
  };
}

function guestFields(
  id: number,
  mode: ResponseMode,
  guest?: Guest,
  needsFormalAttendance = false,
) {
  const detailsMode = mode === "details";
  const card = document.createElement("fieldset");
  card.className = "rsvp-guest";
  card.innerHTML = `
    <legend></legend>
    <button type="button" class="rsvp-text-action rsvp-remove">Remove</button>
    <label class="rsvp-field"><span>Full name</span>
      <input type="text" class="rsvp-name" autocomplete="section-guest${id} name" required maxlength="100" />
    </label>
    <fieldset class="rsvp-attendance">
      <legend>${detailsMode ? "Do you think you can make it?" : "Will you attend?"}</legend>
      <div class="rsvp-choices">
        <label><input type="radio" name="attendance-${id}" value="attending" required /> ${detailsMode ? "Yes" : "Joyfully accept"}</label>
        ${detailsMode ? `<label><input type="radio" name="attendance-${id}" value="unsure" required /> Not sure yet</label>` : ""}
        <label><input type="radio" name="attendance-${id}" value="declining" required /> ${detailsMode ? "No" : "Regretfully decline"}</label>
      </div>
    </fieldset>
    <fieldset class="rsvp-hotel" aria-describedby="hotel-help-${id}" hidden disabled>
      <legend>Would you need a hotel room?</legend>
      <p id="hotel-help-${id}">This helps us plan our room block.</p>
      <div class="rsvp-choices">
        <label><input type="radio" name="hotel-${id}" value="yes" required /> <span class="rsvp-hotel-yes-label">Yes</span></label>
        <label><input type="radio" name="hotel-${id}" value="no" required /> No</label>
      </div>
    </fieldset>
    <fieldset class="rsvp-food" aria-label="Dietary needs" hidden disabled>
      <label class="rsvp-field"><span>Allergies or dietary notes <small>(optional)</small></span>
        <textarea rows="2" maxlength="500"></textarea>
      </label>
    </fieldset>`;

  const name = element<HTMLInputElement>(card, ".rsvp-name");
  const food = element<HTMLFieldSetElement>(card, ".rsvp-food");
  const attendance = element<HTMLFieldSetElement>(card, ".rsvp-attendance");
  const hotel = element<HTMLFieldSetElement>(card, ".rsvp-hotel");
  const hotelYesLabel = element<HTMLElement>(hotel, ".rsvp-hotel-yes-label");
  const attending = element<HTMLInputElement>(
    attendance,
    '[value="attending"]',
  );
  const notes = element<HTMLTextAreaElement>(food, "textarea");

  if (guest) {
    name.value = guest.name;
    const savedAttendance = attendance.querySelector<HTMLInputElement>(
      `[value="${guest.attendance}"]`,
    );
    // Every early planning answer needs a fresh choice when formal RSVPs open.
    if (savedAttendance && !needsFormalAttendance)
      savedAttendance.checked = true;
    notes.value = guest.dietaryNotes;
  }
  if (guest?.hotelNeeded && guest.hotelNeeded !== "unsure") {
    element<HTMLInputElement>(hotel, `[value="${guest.hotelNeeded}"]`).checked =
      true;
  }
  function syncAttendance() {
    food.hidden = detailsMode || !attending.checked;
    food.disabled = food.hidden;
    const unsure =
      attendance.querySelector<HTMLInputElement>('[value="unsure"]');
    hotelYesLabel.textContent = unsure?.checked
      ? "Yes, if we can make it"
      : "Yes";
    hotel.hidden = !attending.checked && !unsure?.checked;
    hotel.disabled = hotel.hidden;
  }
  syncAttendance();
  attendance.addEventListener("change", syncAttendance);
  name.addEventListener("input", () => {
    name.setCustomValidity(
      name.value && !name.value.trim() ? "Please enter the guest’s name." : "",
    );
  });

  return {
    card,
    name,
    value(): Guest {
      const selected =
        attendance.querySelector<HTMLInputElement>("input:checked");
      if (!selected) throw new Error("Attendance is required");
      // A legacy "unsure" stays stored while hidden, but is never guessed as
      // Yes or No. When the question is visible, a fresh answer is required.
      const hotelNeeded =
        hotel.querySelector<HTMLInputElement>("input:checked")?.value ??
        guest?.hotelNeeded;
      return {
        name: name.value.trim(),
        attendance: selected.value as Attendance,
        ...(hotelNeeded ? { hotelNeeded: hotelNeeded as HotelNeeded } : {}),
        ...(guest?.meal && (detailsMode || attending.checked)
          ? { meal: guest.meal }
          : {}),
        // Hidden fields retain human-entered preferences for a later RSVP.
        dietaryNotes:
          detailsMode || attending.checked ? notes.value.trim() : "",
      };
    },
  };
}

export function showRsvp(opener: HTMLElement) {
  const { familyCopy, offlineReview, responseMode } = rsvpMode();
  const detailsMode = responseMode === "details";
  const saveLabel = detailsMode ? "Save details" : "Save RSVP";
  const subject = detailsMode ? "details" : "reply";
  const dialog = document.createElement("dialog");
  dialog.className = "rsvp-dialog";
  dialog.setAttribute("aria-labelledby", "rsvp-title");
  dialog.innerHTML = `
    <div class="rsvp-sheet">
      <button type="button" class="rsvp-close" aria-label="Close ${detailsMode ? "details form" : "RSVP"}">
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M3 3l12 12M15 3L3 15" fill="none" stroke="currentColor" stroke-width="1.5" /></svg>
      </button>
      <h2 id="rsvp-title" tabindex="-1" autofocus>${detailsMode ? "Share your details" : "Your RSVP"}</h2>
      <p class="rsvp-intro" role="status"></p>
      <button type="button" class="rsvp-primary rsvp-retry" hidden>Try again</button>
      <form hidden novalidate>
        <fieldset class="rsvp-editor" aria-label="Your ${subject}">
          <div class="rsvp-cards"></div>
          <button type="button" class="rsvp-text-action rsvp-add">Add another invited guest</button>
          <fieldset class="rsvp-contact"></fieldset>
        </fieldset>
        <p class="rsvp-error" role="alert" hidden></p>
        <button type="button" class="rsvp-text-action rsvp-reload" hidden>Replace my edits with the saved ${subject}</button>
        <div class="rsvp-footer">
          <p class="rsvp-preview-note">This local preview saves your ${subject} without sending email. Return in this browser to make changes.</p>
          <button type="submit" class="rsvp-primary rsvp-save">${saveLabel}</button>
        </div>
      </form>
      <div class="rsvp-confirmation" hidden>
        <div class="rsvp-sent-header">
          <div class="rsvp-sent-animation" aria-hidden="true">
            <div class="rsvp-envelope">
              <div class="rsvp-envelope-letter"></div>
              <div class="rsvp-envelope-front"></div>
              <div class="rsvp-envelope-flap"></div>
              <div class="rsvp-envelope-stamp"></div>
            </div>
            <span class="rsvp-sent-check">✓</span>
          </div>
          <div class="rsvp-finished-actions">
            <button type="button" class="rsvp-primary rsvp-done">Done</button>
            <button type="button" class="rsvp-text-action rsvp-edit">Edit response</button>
          </div>
        </div>
        <ul class="rsvp-summary"></ul>
        <section class="rsvp-contact-summary" hidden>
          <h3>Household contact details</h3>
          <dl></dl>
        </section>
        <div class="rsvp-calendar-slot" hidden></div>
      </div>
    </div>`;
  const close = element<HTMLButtonElement>(dialog, ".rsvp-close");
  const title = element(dialog, "#rsvp-title");
  const intro = element(dialog, ".rsvp-intro");
  const retry = element<HTMLButtonElement>(dialog, ".rsvp-retry");
  const form = element<HTMLFormElement>(dialog, "form");
  const editor = element<HTMLFieldSetElement>(form, ".rsvp-editor");
  const cards = element(form, ".rsvp-cards");
  const add = element<HTMLButtonElement>(form, ".rsvp-add");
  const contact = contactFields(element(form, ".rsvp-contact"), detailsMode);
  const error = element(form, ".rsvp-error");
  const reload = element<HTMLButtonElement>(form, ".rsvp-reload");
  const save = element<HTMLButtonElement>(form, ".rsvp-save");
  const confirmation = element(dialog, ".rsvp-confirmation");
  const rows: ReturnType<typeof guestFields>[] = [];
  let nextId = 0;
  let etag = "";
  let isEditing = false;
  let saving = false;
  let dirty = false;
  let viewGeneration = 0;
  const lifetime = new AbortController();
  const service = getService();
  const hosted = service?.hosted;
  function requestSignal() {
    return AbortSignal.any([
      lifetime.signal,
      service?.signal() ?? AbortSignal.timeout(15000),
    ]);
  }
  function updateRowLabels() {
    rows.forEach(({ card }, index) => {
      const label = `Guest ${index + 1}`;
      element(card, "legend").textContent = label;
      const remove = element<HTMLButtonElement>(card, ".rsvp-remove");
      remove.hidden = rows.length === 1;
      remove.setAttribute("aria-label", `Remove guest ${index + 1}`);
    });
    add.hidden = rows.length >= 12;
    updateContactRequirement();
  }
  function updateContactRequirement() {
    const allDeclining =
      rows.length > 0 &&
      rows.every(
        ({ card }) =>
          card.querySelector<HTMLInputElement>(
            '.rsvp-attendance [value="declining"]',
          )?.checked,
      );
    contact.setRequired(detailsMode && !allDeclining);
  }
  function addRow(guest?: Guest, needsFormalAttendance = false) {
    const row = guestFields(
      ++nextId,
      responseMode,
      guest,
      needsFormalAttendance,
    );
    rows.push(row);
    cards.append(row.card);
    element(row.card, ".rsvp-remove").addEventListener("click", () => {
      const index = rows.indexOf(row);
      rows.splice(index, 1);
      row.card.remove();
      dirty = true;
      updateRowLabels();
      rows[Math.min(index, rows.length - 1)]?.name.focus();
    });
    updateRowLabels();
    return row;
  }
  function displayForm(reply: Reply | null) {
    dirty = false;
    isEditing = reply !== null;
    rows.length = 0;
    cards.replaceChildren();
    if (reply) {
      for (const guest of reply.guests)
        addRow(guest, responseMode === "rsvp" && reply.stage === "details");
    } else {
      addRow();
    }
    contact.load(reply?.contact);
    updateContactRequirement();
    form.hidden = false;
    confirmation.hidden = true;
    retry.hidden = true;
    error.hidden = true;
    reload.hidden = true;
    save.disabled = false;
    save.textContent = detailsMode
      ? saveLabel
      : isEditing
        ? "Save changes"
        : saveLabel;
    title.textContent = detailsMode
      ? isEditing
        ? "Update your details"
        : "Share your details"
      : isEditing
        ? "Update your RSVP"
        : "Your RSVP";
    const planningView =
      document.documentElement.dataset.siteView === "private";
    intro.textContent = detailsMode
      ? "Help us plan by sharing your contact details and whether you think you can join us. We’ll ask for your RSVP closer to the celebration."
      : isEditing
        ? "You can update your household’s reply here."
        : "Please reply for each guest named on your invitation.";
    if (!detailsMode && planningView) {
      intro.append(" All food will be vegan.");
      const foodNote = document
        .querySelector("[data-food-note]")
        ?.cloneNode(true);
      if (foodNote) intro.append(" ", foodNote);
    }
    dialog.scrollTop = 0;
  }
  function showConflict() {
    error.textContent = detailsMode
      ? "Newer details were saved in another tab. Load them to continue editing."
      : "A newer reply was saved in another tab. Load it to continue editing.";
    error.hidden = false;
    reload.hidden = false;
    save.disabled = true;
  }
  async function load(background = false) {
    if (!service) return;
    const started = ++viewGeneration;
    // A stale edit stays on screen until the guest successfully loads the newer reply.
    const replacing = !form.hidden;
    if (!background) {
      retry.hidden = true;
      reload.disabled = true;
      editor.disabled = replacing;
      if (!replacing)
        intro.textContent = detailsMode
          ? "Opening your details…"
          : "Opening your reply card…";
    }
    try {
      const result = await service.cache.refresh();
      if (
        !result ||
        lifetime.signal.aborted ||
        started !== viewGeneration ||
        saving
      )
        return;
      if (background) {
        if (result.etag === etag) return;
        if (dirty) {
          showConflict();
          return;
        }
      }
      if (hosted)
        element(form, ".rsvp-preview-note").textContent =
          service.editInstructions;
      etag = result.etag;
      displayForm(result.reply);
      if (replacing && !background) title.focus();
    } catch {
      if (lifetime.signal.aborted || started !== viewGeneration || background)
        return;
      if (replacing) {
        error.textContent = `Your saved ${subject} couldn’t be loaded. Your edits are still here. Please try again.`;
      } else {
        intro.textContent = detailsMode
          ? "Your details couldn’t be opened. Please try again."
          : "Your reply card couldn’t be opened. Please try again.";
        retry.hidden = false;
      }
    } finally {
      if (started === viewGeneration && !saving) {
        editor.disabled = false;
        reload.disabled = false;
      }
    }
  }
  function displayConfirmation(reply: Reply) {
    const summary = element(confirmation, ".rsvp-summary");
    summary.replaceChildren();
    for (const guest of reply.guests) {
      const entry = document.createElement("li");
      const name = document.createElement("strong");
      name.textContent = guest.name;
      const details = document.createElement("span");
      details.textContent = detailsMode
        ? guest.attendance === "attending"
          ? "Thinks they can make it"
          : guest.attendance === "unsure"
            ? "Not sure yet"
            : "Doesn’t think they can make it"
        : guest.attendance === "attending"
          ? "Attending"
          : guest.attendance === "unsure"
            ? "RSVP not yet confirmed"
            : "Regretfully declines";
      entry.append(name, details);
      if (guest.attendance !== "declining" && guest.hotelNeeded) {
        const hotel = document.createElement("span");
        hotel.textContent = `Hotel room: ${
          guest.hotelNeeded === "yes"
            ? "Yes"
            : guest.hotelNeeded === "no"
              ? "No"
              : "Not sure yet"
        }`;
        entry.append(hotel);
      }
      if (
        !detailsMode &&
        guest.attendance === "attending" &&
        guest.dietaryNotes
      ) {
        const note = document.createElement("span");
        note.textContent = guest.dietaryNotes;
        entry.append(note);
      }
      summary.append(entry);
    }
    const contactSummary = element(confirmation, ".rsvp-contact-summary");
    const list = element(contactSummary, "dl");
    list.replaceChildren();
    for (const [label, value] of [
      ["Email address", reply.contact.email],
      ["Phone number", reply.contact.phone],
      ["Mailing address", reply.contact.mailingAddress],
    ] as const) {
      if (!value) continue;
      const term = document.createElement("dt");
      term.textContent = label;
      const detail = document.createElement("dd");
      detail.textContent = value;
      list.append(term, detail);
    }
    contactSummary.hidden = !list.childElementCount;
    const calendarSlot = element(confirmation, ".rsvp-calendar-slot");
    calendarSlot.replaceChildren();
    const calendarTemplate = document.querySelector<HTMLTemplateElement>(
      "#response-calendar-options",
    );
    if (
      calendarTemplate &&
      reply.guests.some((guest) => guest.attendance === "attending")
    ) {
      calendarSlot.append(calendarTemplate.content.cloneNode(true));
    }
    calendarSlot.hidden = !calendarSlot.hasChildNodes();
    title.textContent = detailsMode
      ? "Your details are saved"
      : "Your reply is saved";
    intro.textContent = detailsMode
      ? hosted
        ? `Thank you for sharing your details. We’ll ask for your RSVP closer to the celebration. ${service?.editInstructions}`
        : "Thank you for sharing your details. They’re saved in this local preview. You can return in this browser to update them."
      : hosted
        ? `Thank you for replying. ${service?.editInstructions}`
        : "Thank you for replying. Your RSVP is saved in this local preview. You can return in this browser to update it.";
    form.hidden = true;
    confirmation.hidden = false;
    dialog.scrollTop = 0;
    title.focus();
    element<HTMLButtonElement>(confirmation, ".rsvp-edit").onclick = () => {
      displayForm(reply);
      title.focus();
    };
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (offlineReview || saving || !reload.hidden) return;
    // Autofill can replace values without input/change events. Refresh custom
    // errors before checking the form's native required and email constraints.
    updateContactRequirement();
    contact.validate();
    if (!form.reportValidity()) return;
    const reply: Reply = {
      schemaVersion: 2,
      stage: responseMode,
      guests: rows.map((row) => row.value()),
      contact: contact.value(),
    };
    saving = true;
    // The save owns the next revision. An older in-flight read may finish, but
    // cannot update either this form or the cache after this point.
    viewGeneration++;
    service?.cache.invalidateRead();
    editor.disabled = true;
    save.disabled = true;
    close.disabled = true;
    error.hidden = true;
    save.textContent = "Saving…";
    try {
      const response = hosted
        ? await hosted.request(requestSignal(), { etag, reply })
        : await fetch("/api/rsvp", {
            method: "PUT",
            headers: { "Content-Type": "application/json", "If-Match": etag },
            body: JSON.stringify({ reply }),
            signal: requestSignal(),
          });
      if (response.status === 412) {
        showConflict();
        reload.focus();
        return;
      }
      if (response.status === 401) {
        error.textContent = hosted
          ? `Reopen your ${subject} in this browser to restore your edit session.`
          : detailsMode
            ? "Your browser needs cookies to save changes. Allow cookies for this site, then reopen your details."
            : "Your browser needs its reply cookie to save changes. Allow cookies for this site, then reopen your reply card.";
        error.hidden = false;
        return;
      }
      if (response.status === 400) {
        const result = await response.json();
        error.textContent =
          typeof result.error === "string"
            ? result.error
            : `Please check your ${subject} and try again.`;
        error.hidden = false;
        return;
      }
      const result = await readResult(response);
      if (!result.reply) throw new Error("Saved reply missing");
      service?.cache.confirm(result);
      etag = result.etag;
      displayConfirmation(result.reply);
    } catch {
      error.textContent =
        "We couldn’t confirm your save. Your edits are still here. Please try again.";
      error.hidden = false;
    } finally {
      editor.disabled = false;
      saving = false;
      close.disabled = false;
      save.disabled = !reload.hidden;
      save.textContent = detailsMode
        ? saveLabel
        : isEditing
          ? "Save changes"
          : saveLabel;
    }
  });
  form.addEventListener("input", () => {
    dirty = true;
  });
  form.addEventListener("change", (event) => {
    dirty = true;
    if (
      event.target instanceof Element &&
      event.target.closest(".rsvp-attendance")
    )
      updateContactRequirement();
  });
  add.addEventListener("click", () => {
    dirty = true;
    addRow().name.focus();
  });
  retry.addEventListener("click", () => void load());
  reload.addEventListener("click", () => void load());
  close.addEventListener("click", () => dialog.close());
  element(confirmation, ".rsvp-done").addEventListener("click", () =>
    dialog.close(),
  );
  dialog.addEventListener("keydown", (event) => {
    if (event.key !== "Tab") return;
    const buttons = Array.from(
      dialog.querySelectorAll<HTMLButtonElement>("button:enabled"),
    ).filter((button) => button.getClientRects().length > 0);
    const first = buttons[0];
    const last = buttons.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  });
  dialog.addEventListener("cancel", (event) => {
    if (saving) event.preventDefault();
  });
  dialog.addEventListener(
    "close",
    () => {
      lifetime.abort();
      dialog.remove();
      opener.focus({ preventScroll: true });
    },
    { once: true },
  );
  document.body.append(dialog);
  dialog.showModal();
  if (offlineReview) {
    const note = element(form, ".rsvp-preview-note");
    note.textContent = familyCopy
      ? `Family preview · Please use sample details. This copy does not store or send ${detailsMode ? "details" : "replies"}.`
      : detailsMode
        ? "Details collection opens soon. You can preview the fields here. Details are not being collected yet."
        : "RSVPs open soon. You can preview the fields here. Replies are not being collected yet.";
    note.classList.add("rsvp-offline-note");
    intro.after(note);
    displayForm(null);
    save.textContent = "Preview only";
    save.disabled = true;
  } else {
    const cached = service?.cache.current;
    if (cached) {
      etag = cached.etag;
      if (hosted)
        element(form, ".rsvp-preview-note").textContent =
          service.editInstructions;
      displayForm(cached.reply);
      if (!service.cache.fresh) void load(true);
    } else {
      void load();
    }
  }
}

export function setupRsvp() {
  // Idle work and intent warming share the same read with an immediate click.
  // Offline/family previews never create an identity or contact the service.
  if (!rsvpMode().offlineReview) {
    if (typeof window.requestIdleCallback === "function") {
      window.requestIdleCallback(warmReply, { timeout: 2000 });
    } else {
      window.setTimeout(warmReply, 1000);
    }
    for (const eventName of ["pointerover", "focusin"]) {
      document.addEventListener(eventName, (event) => {
        if (
          event.target instanceof Element &&
          event.target.closest("[data-open-rsvp]")
        )
          warmReply();
      });
    }
  }
  document.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const opener = event.target.closest<HTMLElement>("[data-open-rsvp]");
    if (!opener) return;
    event.preventDefault();
    if (!document.querySelector(".rsvp-dialog[open]")) showRsvp(opener);
  });
}
