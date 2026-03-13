export function slugifyName(name: string) {
  return name
    .trim()
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "") // remove diacritics
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 40)
    .replace(/^-|-$/g, "");
}

export function dateYYYYMMDD(d: Date) {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function microsToken(d: Date) {
  // JS Date is ms precision; we'll use ms since epoch in base36 (compact + unique enough)
  return d.getTime().toString(36);
}


export function buildPublicId(name: string, d: Date, suffix?: string) {
  const n = slugifyName(name) || "unknown";
  const date = dateYYYYMMDD(d);
  const tok = microsToken(d);
  return suffix ? `${n}/${date}/${tok}-${suffix}` : `${n}/${date}/${tok}`;
}
