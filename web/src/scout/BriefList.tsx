import { useEffect, useState } from "react";
import { Content } from "../Shell";
import { card, hint, label, Loading, Problem } from "../ui";
import type { ScoutApi, ThreadSummary } from "./api";
import { Composer } from "./Composer";
import { StatusTag } from "./StatusTag";

/**
 * Scout's first screen: start a new Brief, then every Brief so far, newest first as Scout lists them.
 * In the demo (sample) it says the Briefs are made up, and New Brief is off.
 */
export function BriefList({ api, open, sample = false }: { api: ScoutApi; open: (id: string) => void; sample?: boolean }) {
  const [threads, setThreads] = useState<ThreadSummary[]>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    api
      .threads()
      .then((r) => setThreads(r.threads))
      .catch((e: Error) => setError(e.message));
  }, [api]);

  return (
    <Content>
      {sample && (
        <section aria-labelledby="sample-data" className={`mb-4 ${card}`}>
          <h2 id="sample-data" className="text-lg font-bold">
            Sample data
          </h2>
          <p className={hint}>
            The real Travel Scout runs on live daily search limits, so the demo shows sample Briefs. Every flight,
            price and link here is made up, and nothing can be started or changed.
          </p>
        </section>
      )}
      <section aria-labelledby="new-brief" className={card}>
        <h2 id="new-brief" className="text-lg font-bold">
          New Brief
        </h2>
        <p className={hint}>
          Describe the trip in your own words: award seats with points, or cash fares; who's going, from where to
          where, by when, cabins, cards and limits. Travel Scout asks about anything missing.
        </p>
        <Composer
          label="Describe the trip"
          placeholder="Six of us, Nice to LA by July 19…"
          button="Start"
          send={async (text) => open((await api.start(text)).thread_id)}
          disabled={sample}
        />
      </section>
      <h2 className={`mt-6 ${label}`}>Briefs</h2>
      {error && <Problem>{error}</Problem>}
      {threads === undefined && !error && <Loading>Loading…</Loading>}
      {threads?.length === 0 && <p className={hint}>No Briefs yet.</p>}
      <ul className="mt-2 space-y-2">
        {threads?.map((t) => (
          <li key={t.thread_id}>
            <button
              type="button"
              onClick={() => open(t.thread_id)}
              className="flex w-full items-center justify-between gap-3 rounded-2xl bg-white p-4 text-left"
            >
              <span className="min-w-0 text-sm font-semibold">{t.title}</span>
              <StatusTag>{t.pending_version ? `version ${t.pending_version} to approve` : t.status}</StatusTag>
            </button>
          </li>
        ))}
      </ul>
    </Content>
  );
}
