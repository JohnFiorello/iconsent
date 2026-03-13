"use client";

import { useState } from "react";
import { supabase } from "../lib/supabase";

function excerpt(text: string, max = 160) {
  const t = (text ?? "").trim().replace(/\s+/g, " ");
  if (t.length <= max) return t;
  return t.slice(0, max - 1) + "…";
}

// Minimal sanitizer for Supabase filter syntax in .or(...)
function safeOrQuery(input: string) {
  return input.replace(/[(),]/g, " ").replace(/\s+/g, " ").trim();
}

export default function SearchPage() {
  const [q, setQ] = useState("");
  const [submittedQ, setSubmittedQ] = useState("");

  const [results, setResults] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  async function runSearch(query: string) {
    const trimmed = query.trim();
    const safe = safeOrQuery(trimmed);

    setSubmittedQ(trimmed);
    setErrorMsg("");
    setLoading(true);
    setResults([]);

    if (!safe) {
      setLoading(false);
      return;
    }

    const { data, error } = await supabase
      .from("consents")
      .select("public_id, name, title, statement, mode, is_indexed, created_at")
      .eq("is_indexed", true)
      .or(
        `name.ilike.%${safe}%,title.ilike.%${safe}%,statement.ilike.%${safe}%,public_id.ilike.%${safe}%`
      )
      .order("created_at", { ascending: false })
      .limit(25);

    if (error) {
      setErrorMsg(error.message);
      setLoading(false);
      return;
    }

    setResults(data ?? []);
    setLoading(false);
  }

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100">
      <header className="sticky top-0 z-10 border-b border-zinc-800 bg-zinc-950/80 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
  <div className="font-semibold tracking-tight">iconsent</div>

  <div className="flex items-center gap-3">
    <a
      href="/"
      className="text-sm text-zinc-300 hover:text-white underline underline-offset-4"
    >
      Home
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

      <div className="mx-auto max-w-3xl px-4 py-10">
        <h1 className="text-2xl font-semibold">Search</h1>
        <p className="mt-2 text-zinc-400">
          Search by name, consent ID, or keywords in the statement.
        </p>

        <div className="mt-6 rounded-2xl border border-zinc-800 bg-zinc-900/40 p-4">
          <label className="text-xs text-zinc-400">Search query</label>

          <form
            className="mt-2 flex gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              await runSearch(q);
            }}
          >
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder='Try: "joe" or "elevator"'
              className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm outline-none focus:border-zinc-500"
            />

            <button
              type="submit"
              className="rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-2 text-sm hover:bg-zinc-900 disabled:opacity-50"
              disabled={!q.trim() || loading}
            >
              {loading ? "..." : "Search"}
            </button>
          </form>

          <div className="mt-3 text-xs text-zinc-500">
            {submittedQ ? (
              <>
                Showing results for:{" "}
                <span className="text-zinc-200">{submittedQ}</span>
              </>
            ) : (
              <>Enter a query and press Enter or Search.</>
            )}
          </div>
        </div>

        <div className="mt-6 rounded-2xl border border-zinc-800 bg-zinc-900/20 p-4">
          {loading ? (
            <div className="text-sm text-zinc-400">Searching…</div>
          ) : errorMsg ? (
            <div className="text-sm text-red-200">Error: {errorMsg}</div>
          ) : results.length === 0 ? (
            <div className="text-sm text-zinc-500">No results yet.</div>
          ) : (
            <div className="space-y-3">
              {results.map((r) => (
                <a
                  key={r.public_id}
                  href={`/c/${r.public_id}`}
                  className="block rounded-xl border border-zinc-800 bg-zinc-950 p-4 hover:bg-zinc-900"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold">
                        {r.name}
                        {r.title ? (
                          <span className="text-zinc-400"> · {r.title}</span>
                        ) : null}
                      </div>
                      <div className="mt-1 text-xs text-zinc-500">
                        {r.public_id} ·{" "}
                        {r.created_at ? new Date(r.created_at).toLocaleString() : ""}
                      </div>

                      {r.statement ? (
                        <div className="mt-2 text-sm text-zinc-300">
                          {excerpt(r.statement)}
                        </div>
                      ) : null}
                    </div>

                    <div
                      className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${
                        r.mode === "consent"
                          ? "bg-green-600 text-white"
                          : "bg-red-600 text-white"
                      }`}
                    >
                      {r.mode === "consent" ? "I Consent" : "I DO NOT Consent"}
                    </div>
                  </div>
                </a>
              ))}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
