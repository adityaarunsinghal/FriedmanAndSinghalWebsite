import rules from "./address-rules.json" with { type: "json" };

export type MailingAddress = {
  country: string;
  street: string;
  city: string;
  region: string;
  postalCode: string;
};

export type AddressRule = {
  name: string;
  require: string;
  fmt: string;
  zip?: string;
  state_name_type?: string;
  zip_name_type?: string;
  locality_name_type?: string;
};

export const addressRules: Record<string, AddressRule> = rules;

/** Format a structured address using the selected country's postal layout. */
export function formatAddress_(address: MailingAddress): string {
  const rule = addressRules[address.country];
  if (!rule) return "";
  const fields: Record<string, string> = {
    A: address.street,
    C: address.city,
    S: address.region,
    Z: address.postalCode,
  };
  const lines = rule.fmt
    .split("%n")
    .flatMap((line) =>
      line
        .replace(/%([A-Z])/g, (_, code: string) => fields[code] || "")
        .split("\n"),
    )
    .map((line) => line.replace(/[ \t]+/g, " ").replace(/^[\s,]+|[\s,]+$/g, ""))
    .filter(Boolean);
  return [...lines, rule.name].join("\n");
}

/** Validate saved fields without inventing missing country-specific values. */
export function normalizeAddress_(value: unknown): MailingAddress {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Enter your complete mailing address.");
  const input = value as Record<string, unknown>;
  const field = (key: keyof MailingAddress, limit: number): string => {
    const candidate = input[key] === undefined ? "" : input[key];
    if (typeof candidate !== "string" || candidate.length > limit)
      throw new Error("Check your mailing address fields.");
    const text =
      key === "street" ? candidate.replace(/\r\n?/g, "\n") : candidate;
    if (
      [...text].some((character) => {
        const code = character.charCodeAt(0);
        return (
          code === 127 || (code < 32 && !(key === "street" && code === 10))
        );
      })
    )
      throw new Error("Check your mailing address fields.");
    return text.trim();
  };
  const country = field("country", 2).toUpperCase();
  const rule = addressRules[country];
  if (!rule) throw new Error("Choose your country.");
  const address: MailingAddress = {
    country,
    street: field("street", 300),
    city: field("city", 100),
    region: field("region", 100),
    postalCode: field("postalCode", 32).toUpperCase(),
  };
  const required: Record<string, keyof MailingAddress> = {
    A: "street",
    C: "city",
    S: "region",
    Z: "postalCode",
  };
  const labels: Record<string, string> = {
    A: "street address",
    C: "city",
    S: "state or province",
    Z: "postal code",
  };
  for (const code of new Set(`A${rule.require}`)) {
    const key = required[code];
    if (key && !address[key]) throw new Error(`Enter your ${labels[code]}.`);
  }
  if (
    address.postalCode &&
    rule.zip &&
    !new RegExp(`^(?:${rule.zip})$`, "i").test(address.postalCode)
  )
    throw new Error(`Check the postal code for ${rule.name}.`);
  if (formatAddress_(address).length > 500)
    throw new Error("Keep the mailing address under 500 characters.");
  return address;
}
