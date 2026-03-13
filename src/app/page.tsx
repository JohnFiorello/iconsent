"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./lib/supabase";
import { buildPublicId } from "./lib/publicId";

type Mode = "consent" | "do_not_consent";

type ConsentRow = {
  id: string;
  public_id: string;
  name: string;
  title: string | null;
  statement: string;
  mode: Mode;
  is_indexed: boolean;
  created_at: string;
  supersedes_id: string | null;
};

function excerpt(text: string, max = 220) {
  const t = (text ?? "").trim().replace(/\s+/g, " ");
  if (t.length <= max) return t;
  return t.slice(0, max - 1) + "…";
}

// Minimal sanitizer for Supabase filter syntax in .or(...)
function safeOrQuery(input: string) {
  return input.replace(/[(),]/g, " ").replace(/\s+/g, " ").trim();
}

export default function Home() {
  const [mode, setMode] = useState<Mode>("consent");
  const [title, setTitle] = useState("");
  const [name, setName] = useState("");
  const [statement, setStatement] = useState("");

  // Supersedes public_id string (manual entry + receipt text)
  const [supersedes, setSupersedes] = useState("");


  useEffect(() => {
    const params = new URLSearchParams(window.location.search);

    const s = params.get("supersedes");
    const n = params.get("name");
    const t = params.get("title");

    if (s && !supersedes.trim()) setSupersedes(s);
    if (n && !name.trim()) setName(n);
    if (t && !title.trim()) setTitle(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  const [isIndexed, setIsIndexed] = useState(true);

  // Picker modal state
  const [pickOpen, setPickOpen] = useState(false);
  const [pickQuery, setPickQuery] = useState("");
  const [pickLoading, setPickLoading] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);
  const [pickResults, setPickResults] = useState<ConsentRow[]>([]);

  // Selected record to supersede (resolved to latest)
  const [selectedSupersede, setSelectedSupersede] = useState<ConsentRow | null>(null);

  // Fork handling in picker
  const [forkOptions, setForkOptions] = useState<ConsentRow[] | null>(null);

  // BIG banner notice + popup modal for auto-advance
  const [supersedeNotice, setSupersedeNotice] = useState<string | null>(null);
  const [autoAdvanceModal, setAutoAdvanceModal] = useState<null | { from: string; to: string }>(null);

  // Receipt state
  const [submitted, setSubmitted] = useState<null | {
    mode: Mode;
    title: string;
    name: string;
    statement: string;
    supersedes: string;
    isIndexed: boolean;
    timestamp: string;
    publicId: string;
  }>(null);

  // Resolved superseded preview for receipt
  const [receiptSupersededPreview, setReceiptSupersededPreview] = useState<ConsentRow | null>(null);

  // Internal: prevent modal spam on every keystroke for same conversion
  const lastAutoAdvanceRef = useRef<string>("");

  const badge = useMemo(() => {
    return mode === "consent"
      ? { text: "I Consent", cls: "bg-green-600" }
      : { text: "I DO NOT Consent", cls: "bg-red-600" };
  }, [mode]);

  const remaining = 5000 - statement.length;

  // -----------------------------
  // Chain guardrail helpers
  // -----------------------------
  async function getChildrenBySupersedesId(parentId: string) {
    const { data, error } = await supabase
      .from("consents")
      .select("id, public_id, name, title, statement, mode, is_indexed, created_at, supersedes_id")
      .eq("supersedes_id", parentId)
      .order("created_at", { ascending: false })
      .limit(25);

    if (error) throw new Error(error.message);
    return (data as ConsentRow[]) ?? [];
  }

  async function resolveToLatest(start: ConsentRow) {
    let current = start;
    const seen = new Set<string>();

    for (let i = 0; i < 25; i++) {
      if (seen.has(current.id)) break;
      seen.add(current.id);

      const children = await getChildrenBySupersedesId(current.id);

      if (children.length === 0) {
        return { latest: current, forked: false as const, forkOptions: null as ConsentRow[] | null };
      }

      if (children.length === 1) {
        current = children[0];
        continue;
      }

      return { latest: current, forked: true as const, forkOptions: children };
    }

    return { latest: current, forked: false as const, forkOptions: null as ConsentRow[] | null };
  }

  async function lookupByPublicId(publicId: string) {
    const { data, error } = await supabase
      .from("consents")
      .select("id, public_id, name, title, statement, mode, is_indexed, created_at, supersedes_id")
      .eq("public_id", publicId)
      .maybeSingle();

    if (error) throw new Error(error.message);
    return (data as ConsentRow | null) ?? null;
  }

  // -----------------------------
  // NEW: Resolve supersedes as user types/pastes (debounced)
  // -----------------------------
  useEffect(() => {
    // If user is not entering anything, clear derived state
    const raw = supersedes.trim();
    if (!raw) {
      setSelectedSupersede(null);
      setSupersedeNotice(null);
      return;
    }

    // If they selected from picker and it matches, don't re-resolve
    if (selectedSupersede && raw === selectedSupersede.public_id) return;

    // Debounce to avoid hammering DB on every keystroke
    const t = setTimeout(async () => {
      try {
        // Only try to resolve once the ID looks "complete-ish"
        // (public_id contains slashes, so length threshold works better than regex)
        if (raw.length < 8) return;

        const base = await lookupByPublicId(raw);
        if (!base) return; // don't show errors while typing

        const resolved = await resolveToLatest(base);

        if (resolved.forked && resolved.forkOptions) {
          // If fork exists, force them to use Search & Select
          setSupersedeNotice(
            "⚠️ This consent has multiple newer versions (a fork). Click “Search & select” to choose the branch you want to extend."
          );
          setSelectedSupersede(null);
          return;
        }

        const latest = resolved.latest;

        // Always set the preview to the latest
        setSelectedSupersede(latest);

        if (latest.public_id !== raw) {
          const msg = `⚠️ You entered an older version. We will supersede the LATEST version instead: ${latest.public_id}`;
          setSupersedeNotice(msg);

          // Popup modal (only once per unique from->to)
          const key = `${raw}=>${latest.public_id}`;
          if (lastAutoAdvanceRef.current !== key) {
            lastAutoAdvanceRef.current = key;
            setAutoAdvanceModal({ from: raw, to: latest.public_id });
          }

          // Also update the input so the user sees the new actual target
          setSupersedes(latest.public_id);
        } else {
          setSupersedeNotice(null);
        }
      } catch {
        // Silent fail while typing
      }
    }, 450);

    return () => clearTimeout(t);
  }, [supersedes]); // intentionally not depending on selectedSupersede to avoid loops

  // -----------------------------
  // Picker search (indexed-only)
  // -----------------------------
  useEffect(() => {
    if (!pickOpen) return;

    const q = safeOrQuery(pickQuery.trim());
    if (q.length < 2) {
      setPickResults([]);
      setPickError(null);
      return;
    }

    const handle = setTimeout(async () => {
      setPickLoading(true);
      setPickError(null);

      const { data, error } = await supabase
        .from("consents")
        .select("id, public_id, name, title, statement, mode, is_indexed, created_at, supersedes_id")
        .eq("is_indexed", true)
        .or(
          [
            `public_id.ilike.%${q}%`,
            `name.ilike.%${q}%`,
            `title.ilike.%${q}%`,
            `statement.ilike.%${q}%`,
          ].join(",")
        )
        .order("created_at", { ascending: false })
        .limit(25);

      if (error) {
        setPickError(error.message);
        setPickResults([]);
      } else {
        setPickResults(((data as ConsentRow[]) ?? []).filter(Boolean));
      }

      setPickLoading(false);
    }, 250);

    return () => clearTimeout(handle);
  }, [pickOpen, pickQuery]);

  // -----------------------------
  // Submit handler
  // -----------------------------
  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();

    const trimmedName = name.trim();
    const trimmedStatement = statement.trim();
    const trimmedTitle = title.trim();
    const trimmedSupersedes = supersedes.trim();

    if (!trimmedName) return alert("Name is required.");
    if (trimmedName.length > 200) return alert("Name must be 200 characters or less.");
    if (trimmedTitle.length > 200) return alert("Title must be 200 characters or less.");
    if (!trimmedStatement) return alert("Statement is required.");
    if (trimmedStatement.length > 5000) return alert("Statement must be 5000 characters or less.");

    const now = new Date();
    let publicId = buildPublicId(trimmedName, now);

    // Determine supersedes_id UUID (always resolved to latest)
    let supersedesId: string | null = null;
    let resolvedSupersede: ConsentRow | null = null;

    if (trimmedSupersedes) {
      // If we already have a selectedSupersede that matches, use it
      if (selectedSupersede && selectedSupersede.public_id === trimmedSupersedes) {
        supersedesId = selectedSupersede.id;
        resolvedSupersede = selectedSupersede;
      } else {
        // Manual paste fallback: lookup + resolve
        const base = await lookupByPublicId(trimmedSupersedes);
        if (!base) {
          alert("Supersedes Consent ID not found in the database.");
          return;
        }

        const resolved = await resolveToLatest(base);

        if (resolved.forked && resolved.forkOptions) {
          alert(
            "That consent has multiple newer versions (a fork). Please click 'Search & select' and choose which branch to extend."
          );
          return;
        }

        resolvedSupersede = resolved.latest;
        supersedesId = resolved.latest.id;

        if (resolved.latest.public_id !== trimmedSupersedes) {
          const msg = `⚠️ You entered an older version. We will supersede the LATEST version instead: ${resolved.latest.public_id}`;
          setSupersedeNotice(msg);
          setSupersedes(resolved.latest.public_id);
          setSelectedSupersede(resolved.latest);

          const key = `${trimmedSupersedes}=>${resolved.latest.public_id}`;
          if (lastAutoAdvanceRef.current !== key) {
            lastAutoAdvanceRef.current = key;
            setAutoAdvanceModal({ from: trimmedSupersedes, to: resolved.latest.public_id });
          }
        }
      }
    }

    // Insert record with retries
    let inserted: any = null;

    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await supabase
        .from("consents")
        .insert({
          public_id: publicId,
          name: trimmedName,
          title: trimmedTitle ? trimmedTitle : null,
          statement: trimmedStatement,
          mode,
          is_indexed: isIndexed,
          supersedes_id: supersedesId,
        })
        .select("public_id, name, title, statement, mode, is_indexed, created_at")
        .single();

      if (!res.error && res.data) {
        inserted = res.data;
        break;
      }

      const suffix = Math.random().toString(36).slice(2, 6);
      publicId = buildPublicId(trimmedName, now, suffix);
    }

    if (!inserted) {
      alert("Submit failed: Could not create record. Please try again.");
      return;
    }

    setSubmitted({
      mode: inserted.mode,
      title: inserted.title ?? "",
      name: inserted.name,
      statement: inserted.statement,
      supersedes: resolvedSupersede ? resolvedSupersede.public_id : trimmedSupersedes,
      isIndexed: inserted.is_indexed,
      timestamp: inserted.created_at,
      publicId: inserted.public_id,
    });

    setReceiptSupersededPreview(resolvedSupersede);
  }

  // -----------------------------
  // Receipt helpers
  // -----------------------------
  function downloadText(filename: string, text: string) {
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  const baseUrl = typeof window !== "undefined" ? window.location.origin : "";

  const receiptText = submitted
    ? `I, ${submitted.name}, ${
        submitted.mode === "consent" ? "Consent to" : "DO NOT Consent to"
      }:\n\n${submitted.statement}\n\nSubmitted: ${submitted.timestamp}\n Link: ${baseUrl}/c/${
        submitted.publicId
      }\n ${submitted.title ? `Title: ${submitted.title}\n` : ""}${
        submitted.supersedes ? `Supersedes: ${submitted.supersedes}\n` : ""
      }${submitted.isIndexed ? "Indexed: Yes" : "Indexed: No"}\n`
    : "";

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100">
      <header className="sticky top-0 z-10 border-b border-zinc-800 bg-zinc-950/80 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
  <div className="font-semibold tracking-tight">iconsent</div>

  <div className="flex items-center gap-3">
    <a
      href="/search"
      className="text-sm text-zinc-300 hover:text-white underline-offset-4 hover:underline"
    >
      Search
    </a>

    <a
      href="https://buymeacoffee.com/JohnFiorello"
      target="_blank"
      rel="noreferrer"
      className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-900"
    >
      Buy me a coffee ☕
    </a>
  </div>
</div>
      </header>

      <div className="mx-auto max-w-3xl px-4 py-8">
        {!submitted ? (
          <form
            onSubmit={onSubmit}
            className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-6 shadow"
          >
            {/* BIG TOP BANNER */}
            {supersedeNotice ? (
              <div className="mb-5 rounded-2xl border border-yellow-800 bg-yellow-950/40 p-4">
                <div className="text-sm font-semibold text-yellow-200">
                  Heads up — we changed your supersede target
                </div>
                <div className="mt-1 text-sm text-yellow-100/90">{supersedeNotice}</div>
              </div>
            ) : null}

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="text-2xl font-semibold">Create a consent record</div>
                <div className="mt-1 text-sm text-zinc-400">
                  Records are immutable. Choose carefully.
                </div>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setMode("consent")}
                  className={`rounded-xl px-4 py-2 text-sm font-medium border ${
                    mode === "consent"
                      ? "border-green-500 bg-green-600 text-white"
                      : "border-zinc-700 bg-zinc-950 text-zinc-200 hover:bg-zinc-900"
                  }`}
                >
                  I Consent
                </button>
                <button
                  type="button"
                  onClick={() => setMode("do_not_consent")}
                  className={`rounded-xl px-4 py-2 text-sm font-medium border ${
                    mode === "do_not_consent"
                      ? "border-red-500 bg-red-600 text-white"
                      : "border-zinc-700 bg-zinc-950 text-zinc-200 hover:bg-zinc-900"
                  }`}
                >
                  I DO NOT Consent
                </button>
              </div>
            </div>

            <div className="mt-6 grid gap-4">
              <div>
                <label className="block text-sm font-medium text-zinc-200">
                  Statement (max 5,000 characters)
                </label>
                <textarea
                  value={statement}
                  onChange={(e) => setStatement(e.target.value)}
                  maxLength={5000}
                  rows={8}
                  className="mt-2 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-zinc-100 outline-none focus:ring-2 focus:ring-zinc-500"
                  placeholder={
                    mode === "consent"
                      ? "Describe what you consent to..."
                      : "Describe what you do NOT consent to..."
                  }
                />
                <div className="mt-2 text-xs text-zinc-400">
                  {remaining} characters remaining
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-sm font-medium text-zinc-200">
                    Name (required, max 200)
                  </label>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={200}
                    className="mt-2 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-zinc-100 outline-none focus:ring-2 focus:ring-zinc-500"
                    placeholder="Your name"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-zinc-200">
                    Title (optional, max 200)
                  </label>
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    maxLength={200}
                    className="mt-2 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-zinc-100 outline-none focus:ring-2 focus:ring-zinc-500"
                    placeholder="Short subject/title"
                  />
                </div>
              </div>

              {/* Supersedes */}
              <div className="rounded-2xl border border-zinc-800 bg-zinc-950/30 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <label className="block text-sm font-medium text-zinc-200">
                      Supersedes Consent ID (optional)
                    </label>
                    <div className="mt-1 text-xs text-zinc-400">
                      If you paste an older version, we’ll automatically supersede the latest version and warn you.
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setPickOpen(true);
                      setPickQuery("");
                      setPickResults([]);
                      setPickError(null);
                      setForkOptions(null);
                    }}
                    className="shrink-0 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-900"
                  >
                    Search & select
                  </button>
                </div>

                <input
                  value={supersedes}
                  onChange={(e) => {
                    setSupersedes(e.target.value);
                    // let the debounced resolver handle the latest resolution
                  }}
                  className="mt-3 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-zinc-100 outline-none focus:ring-2 focus:ring-zinc-500"
                  placeholder="Paste a prior consent ID here (optional)"
                />

                {selectedSupersede ? (
                  <div className="mt-4 rounded-xl border border-zinc-800 bg-zinc-950 p-4">
                    <div className="text-xs font-semibold uppercase tracking-wide text-zinc-400">
                      This new record will supersede (latest)
                    </div>

                    <div className="mt-2 text-sm font-semibold">
                      {selectedSupersede.name}
                      {selectedSupersede.title ? (
                        <span className="text-zinc-400 font-normal"> · {selectedSupersede.title}</span>
                      ) : null}
                    </div>

                    <div className="mt-1 text-xs text-zinc-500">
                      Consent ID: {selectedSupersede.public_id}
                    </div>

                    <div className="mt-3 rounded-xl border border-zinc-800 bg-zinc-900/40 p-3 text-sm text-zinc-200">
                      {excerpt(selectedSupersede.statement)}
                    </div>
                  </div>
                ) : null}
              </div>

              <div className="flex items-start gap-3 rounded-xl border border-zinc-800 bg-zinc-950/50 p-4">
                <input
                  id="indexed"
                  type="checkbox"
                  checked={isIndexed}
                  onChange={(e) => setIsIndexed(e.target.checked)}
                  className="mt-1 h-4 w-4"
                />
                <label htmlFor="indexed" className="text-sm text-zinc-200">
                  Include this record in public search results. If unchecked, it’s still public by URL/Consent ID but won’t appear in search.
                </label>
              </div>

              <button
                type="submit"
                className={`mt-2 rounded-xl px-5 py-3 text-sm font-semibold text-white ${badge.cls} hover:opacity-90`}
              >
                {mode === "consent" ? "I consent" : "I DO NOT Consent"}
              </button>
            </div>

            {/* Picker modal */}
            {pickOpen ? (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4">
                <div className="w-full max-w-2xl rounded-2xl border border-zinc-800 bg-zinc-950 shadow-xl">
                  <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
                    <div className="text-sm font-semibold">Select a record to supersede</div>
                    <button
                      type="button"
                      onClick={() => setPickOpen(false)}
                      className="rounded-lg px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-900 hover:text-white"
                    >
                      Close
                    </button>
                  </div>

                  <div className="p-4">
                    <input
                      value={pickQuery}
                      onChange={(e) => setPickQuery(e.target.value)}
                      placeholder="Search indexed records by name, title, statement, or consent ID…"
                      className="w-full rounded-xl border border-zinc-800 bg-zinc-900/40 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-zinc-600"
                    />

                    <div className="mt-3 text-xs text-zinc-500">
                      Type at least 2 characters. Showing up to 25 results.
                    </div>

                    {pickLoading ? <div className="mt-3 text-sm text-zinc-300">Searching…</div> : null}
                    {pickError ? (
                      <div className="mt-3 rounded-xl border border-red-900/60 bg-red-950/40 p-3 text-sm text-red-200">
                        {pickError}
                      </div>
                    ) : null}

                    {forkOptions ? (
                      <div className="mt-4 rounded-xl border border-yellow-900/60 bg-yellow-950/20 p-3">
                        <div className="text-sm font-semibold text-yellow-200">Fork detected</div>
                        <div className="mt-1 text-xs text-yellow-200/80">
                          Multiple newer versions exist. Choose which branch to extend.
                        </div>

                        <div className="mt-3 space-y-2">
                          {forkOptions.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => {
                                setSupersedeNotice(`⚠️ Fork detected. You're extending this branch: ${opt.public_id}`);
                                setSelectedSupersede(opt);
                                setSupersedes(opt.public_id);
                                setForkOptions(null);
                                setPickOpen(false);
                              }}
                              className="w-full rounded-xl border border-zinc-800 bg-zinc-950 p-3 text-left hover:bg-zinc-900"
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <div className="text-sm font-semibold truncate">
                                    {opt.name}
                                    {opt.title ? (
                                      <span className="text-zinc-400 font-normal"> · {opt.title}</span>
                                    ) : null}
                                  </div>
                                  <div className="mt-1 text-xs text-zinc-500">{opt.public_id}</div>
                                  <div className="mt-2 text-sm text-zinc-200">{excerpt(opt.statement, 140)}</div>
                                </div>

                                <span
                                  className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                                    opt.mode === "consent" ? "bg-green-600" : "bg-red-600"
                                  }`}
                                >
                                  {opt.mode === "consent" ? "I Consent" : "I DO NOT Consent"}
                                </span>
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    <div className="mt-4 space-y-3">
                      {pickResults.map((r) => (
                        <div key={r.id} className="rounded-xl border border-zinc-800 bg-zinc-900/30 p-3">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="text-sm font-semibold truncate">
                                {r.name}
                                {r.title ? <span className="text-zinc-400 font-normal"> · {r.title}</span> : null}
                              </div>
                              <div className="mt-1 text-xs text-zinc-500">{r.public_id}</div>
                              <div className="mt-2 text-sm text-zinc-200">{excerpt(r.statement, 160)}</div>
                            </div>

                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  setPickError(null);
                                  setForkOptions(null);

                                  const resolved = await resolveToLatest(r);

                                  if (resolved.forked && resolved.forkOptions) {
                                    setForkOptions(resolved.forkOptions);
                                    return;
                                  }

                                  const latest = resolved.latest;

                                  if (latest.public_id !== r.public_id) {
                                    const msg = `⚠️ You selected an older version. We will supersede the LATEST version instead: ${latest.public_id}`;
                                    setSupersedeNotice(msg);

                                    const key = `${r.public_id}=>${latest.public_id}`;
                                    if (lastAutoAdvanceRef.current !== key) {
                                      lastAutoAdvanceRef.current = key;
                                      setAutoAdvanceModal({ from: r.public_id, to: latest.public_id });
                                    }
                                  } else {
                                    setSupersedeNotice(null);
                                  }

                                  setSelectedSupersede(latest);
                                  setSupersedes(latest.public_id);
                                  setPickOpen(false);
                                } catch (e: any) {
                                  setPickError(e?.message ?? "Failed to resolve latest record.");
                                }
                              }}
                              className="shrink-0 rounded-xl bg-white px-3 py-2 text-xs font-semibold text-zinc-950 hover:opacity-90"
                            >
                              Select
                            </button>
                          </div>
                        </div>
                      ))}

                      {!pickLoading && pickQuery.trim().length >= 2 && pickResults.length === 0 ? (
                        <div className="rounded-xl border border-zinc-800 bg-zinc-900/20 p-3 text-sm text-zinc-400">
                          No results.
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
          </form>
        ) : (
          <section className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-6 shadow">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="text-2xl font-semibold">Receipt</div>
                <div className="mt-1 text-sm text-zinc-400">
                  Your record has been saved and has a permanent URL.
                </div>
              </div>
              <div className={`rounded-full px-3 py-1 text-xs font-semibold ${badge.cls}`}>
                {badge.text}
              </div>
            </div>

            {/* Consent ID save/copy panel */}
            <div className="mt-4 rounded-xl border border-zinc-800 bg-zinc-950 p-4">
              <div className="text-xs text-zinc-500">Consent ID (save this)</div>
              <div className="mt-1 flex items-center justify-between gap-3">
                <div className="font-mono text-sm text-zinc-100 break-all">{submitted.publicId}</div>
                <button
                  onClick={() => navigator.clipboard.writeText(submitted.publicId)}
                  className="shrink-0 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-900"
                >
                  Copy ID
                </button>
              </div>
            </div>

            {/* Receipt Text block FIRST */}
            <div className="mt-4 text-sm text-zinc-300">
              <div className="mb-2 text-xs text-zinc-500">Verification: Not verified</div>

              <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-4">
                <div className="whitespace-pre-wrap">{receiptText}</div>

                <div className="mt-3 text-sm">
                  <a
                    className="text-zinc-300 hover:text-white underline underline-offset-4"
                    href={`/c/${submitted.publicId}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    View this consent page (shows full chain)
                  </a>
                </div>
              </div>
            </div>

            {/* Supersedes preview BELOW the newest record */}
            {receiptSupersededPreview ? (
              <div className="mt-4 rounded-xl border border-zinc-800 bg-zinc-950 p-4">
                <div className="text-xs font-semibold uppercase tracking-wide text-zinc-400">
                  Supersedes (latest)
                </div>

                <div className="mt-2 text-sm font-semibold">
                  {receiptSupersededPreview.name}
                  {receiptSupersededPreview.title ? (
                    <span className="text-zinc-400 font-normal"> · {receiptSupersededPreview.title}</span>
                  ) : null}
                </div>

                <div className="mt-1 text-xs text-zinc-500">
                  Consent ID: {receiptSupersededPreview.public_id}
                </div>

                <div className="mt-2 rounded-xl border border-zinc-800 bg-zinc-900/40 p-3 text-sm text-zinc-200">
                  {excerpt(receiptSupersededPreview.statement, 220)}
                </div>

                <div className="mt-3 text-sm">
                  <a
                    className="text-zinc-300 hover:text-white underline underline-offset-4"
                    href={`/c/${receiptSupersededPreview.public_id}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open superseded record
                  </a>
                </div>
              </div>
            ) : null}

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                onClick={() => navigator.clipboard.writeText(receiptText)}
                className="rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-2 text-sm hover:bg-zinc-900"
              >
                Copy
              </button>
              <button
                onClick={() => window.print()}
                className="rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-2 text-sm hover:bg-zinc-900"
              >
                Print
              </button>
              <button
                onClick={() => downloadText("iconsent.txt", receiptText)}
                className="rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-2 text-sm hover:bg-zinc-900"
              >
                Download
              </button>
              <button
                onClick={() => {
                  setSubmitted(null);
                  setReceiptSupersededPreview(null);
                  setSupersedes("");
                  setSelectedSupersede(null);
                  setSupersedeNotice(null);
                  setAutoAdvanceModal(null);
                  lastAutoAdvanceRef.current = "";
                }}
                className="rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-2 text-sm hover:bg-zinc-900"
              >
                Create another
              </button>
            </div>
          </section>
        )}
      </div>

      {/* POPUP MODAL for auto-advance */}
      {autoAdvanceModal ? (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 px-4">
          <div className="w-full max-w-lg rounded-2xl border border-yellow-800 bg-zinc-950 p-6 shadow-2xl">
            <div className="text-lg font-semibold text-yellow-200">
              Heads up — we switched your supersede target
            </div>
            <div className="mt-3 text-sm text-zinc-200">
              You entered an older Consent ID:
              <div className="mt-2 rounded-xl border border-zinc-800 bg-zinc-900/40 p-3 font-mono text-xs text-zinc-100 break-all">
                {autoAdvanceModal.from}
              </div>

              We will supersede the <span className="font-semibold">LATEST</span> version instead:
              <div className="mt-2 rounded-xl border border-zinc-800 bg-zinc-900/40 p-3 font-mono text-xs text-zinc-100 break-all">
                {autoAdvanceModal.to}
              </div>
            </div>

            <div className="mt-5 flex justify-end">
              <button
                onClick={() => setAutoAdvanceModal(null)}
                className="rounded-xl bg-yellow-300 px-4 py-2 text-sm font-semibold text-zinc-950 hover:opacity-90"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}
