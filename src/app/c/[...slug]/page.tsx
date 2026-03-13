import { createClient } from "@supabase/supabase-js";

type Props = {
  params: Promise<{ slug: string[] }>;
};

type ConsentRow = {
  id: string;
  public_id: string;
  name: string;
  title: string | null;
  statement: string;
  mode: "consent" | "do_not_consent";
  is_indexed: boolean;
  created_at: string;
  supersedes_id: string | null;
};

function excerpt(text: string, max = 220) {
  const t = (text ?? "").trim().replace(/\s+/g, " ");
  if (t.length <= max) return t;
  return t.slice(0, max - 1) + "…";
}

export default async function ConsentPage({ params }: Props) {
  const resolvedParams = await params;

  const parts = resolvedParams.slug ?? [];
  const raw = parts.join("/");
  const publicId = raw.trim().replace(/[)\].,:;!?]+$/g, "");

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
  const supabase = createClient(url, anonKey, {
    auth: { persistSession: false },
  });

  const selectCols =
    "id, public_id, name, title, statement, mode, is_indexed, created_at, supersedes_id";

  // Fetch current record
  const { data, error } = await supabase
    .from("consents")
    .select(selectCols)
    .eq("public_id", publicId)
    .maybeSingle();

  const row = data as ConsentRow | null;

  if (error || !row) {
    return (
      <main className="min-h-screen bg-zinc-950 text-zinc-100">
        <div className="mx-auto max-w-3xl px-4 py-10">
          <h1 className="text-2xl font-semibold">Not found</h1>
          <p className="mt-2 text-zinc-400">No consent record exists for:</p>

          <pre className="mt-3 rounded-xl border border-zinc-800 bg-zinc-900/40 p-4 text-sm">
            {publicId}
          </pre>

          <a
            href="/"
            className="mt-6 inline-block text-sm text-zinc-300 hover:text-white underline-offset-4 hover:underline"
          >
            Back home
          </a>

          {error ? (
            <pre className="mt-4 rounded-xl border border-zinc-800 bg-zinc-950 p-4 text-xs text-red-200">
              {error.message}
            </pre>
          ) : null}
        </div>
      </main>
    );
  }

  // Walk the chain: current -> previous -> previous...
  const chain: ConsentRow[] = [row];
  const seen = new Set<string>([row.id]);
  let nextId = row.supersedes_id;

  const MAX_DEPTH = 10;

  for (let i = 0; i < MAX_DEPTH && nextId; i++) {
    if (seen.has(nextId)) break;

    const { data: sData, error: sErr } = await supabase
      .from("consents")
      .select(selectCols)
      .eq("id", nextId)
      .maybeSingle();

    if (sErr || !sData) break;

    const prev = sData as ConsentRow;
    chain.push(prev);
    seen.add(prev.id);
    nextId = prev.supersedes_id;
  }

  const badge =
    row.mode === "consent"
      ? { text: "I Consent", cls: "bg-green-600" }
      : { text: "I DO NOT Consent", cls: "bg-red-600" };

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100">
      <header className="sticky top-0 z-10 border-b border-zinc-800 bg-zinc-950/80 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
  <a href="/" className="font-semibold tracking-tight hover:opacity-90">
    iconsent
  </a>

 <div className="flex items-center gap-3">
  <a
    href={`/?supersedes=${encodeURIComponent(row.public_id)}&name=${encodeURIComponent(
      row.name
    )}${row.title ? `&title=${encodeURIComponent(row.title)}` : ""}`}
    className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-900"
  >
    New version
  </a>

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
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-6 shadow">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-2xl font-semibold">
                {row.name}
                {row.title ? (
                  <span className="text-zinc-400 font-normal"> · {row.title}</span>
                ) : null}
              </div>
              <div className="mt-1 text-sm text-zinc-400">Submitted: {row.created_at}</div>
              <div className="mt-1 text-xs text-zinc-500">
                Consent ID: {row.public_id} · Verification: Not verified
              </div>
            </div>

            <div className={`rounded-full px-3 py-1 text-xs font-semibold ${badge.cls}`}>
              {badge.text}
            </div>
          </div>

          <div className="mt-5 rounded-xl border border-zinc-800 bg-zinc-950 p-4">
            <div className="whitespace-pre-wrap">{row.statement}</div>
          </div>

          {/* Chain / History */}
          {chain.length > 1 ? (
            <div className="mt-6 rounded-2xl border border-zinc-800 bg-zinc-900/30 p-4">
              <div className="text-xs font-semibold uppercase tracking-wide text-zinc-400">
                Chain / History
              </div>

              <div className="mt-3 space-y-3">
                {chain.map((c, idx) => {
                  const isCurrent = idx === 0;
                  const label = isCurrent ? "CURRENT" : "PREVIOUS";

                  return (
                    <div
                      key={c.id}
                      className="rounded-xl border border-zinc-800 bg-zinc-950 p-4"
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="rounded-full border border-zinc-700 bg-zinc-900/40 px-2 py-0.5 text-[10px] font-semibold text-zinc-200">
                              {label}
                            </span>

                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                c.mode === "consent" ? "bg-green-600" : "bg-red-600"
                              }`}
                            >
                              {c.mode === "consent" ? "I Consent" : "I DO NOT Consent"}
                            </span>
                          </div>

                          <div className="mt-2 text-sm font-semibold truncate">
                            {c.name}
                            {c.title ? (
                              <span className="text-zinc-400 font-normal"> · {c.title}</span>
                            ) : null}
                          </div>

                          <div className="mt-1 text-xs text-zinc-500">
                            Consent ID: {c.public_id} · Submitted: {c.created_at}
                          </div>

                          {!isCurrent ? (
                            <div className="mt-3 rounded-xl border border-zinc-800 bg-zinc-900/40 p-3 text-sm text-zinc-200">
                              {excerpt(c.statement)}
                            </div>
                          ) : null}
                        </div>

                        <a
                          href={`/c/${c.public_id}`}
                          className="shrink-0 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-900"
                        >
                          Open
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="mt-3 text-xs text-zinc-500">
                Showing up to {MAX_DEPTH + 1} records in the chain.
              </div>
            </div>
          ) : null}

          <div className="mt-4 text-xs text-zinc-500">
            Indexed: {row.is_indexed ? "Yes" : "No"} · Immutable record
          </div>
        </div>
      </div>
    </main>
  );
}
