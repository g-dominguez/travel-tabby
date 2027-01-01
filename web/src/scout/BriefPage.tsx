import { useEffect, useRef, useState } from "react";
import { Content, Tabs } from "../Shell";
import { hint, Loading, primaryButton, Problem, secondaryButton, smallButton } from "../ui";
import type { Message, ScoutApi, Thread } from "./api";
import { CashProposals } from "./CashProposals";
import { Composer } from "./Composer";
import type { ScoutLink } from "./link";
import { Proposals } from "./Proposals";
import { StatusTag } from "./StatusTag";

/** One Brief, with "← All Briefs" back to the list, and its Chat and Proposals as bottom tabs. */
export function BriefPage({
  api,
  threadId,
  back,
  start,
}: {
  api: ScoutApi;
  threadId: string;
  back: () => void;
  /** Where a link from Scout's emails points on this page (#138): a day and hub of Proposals, or a stretch question. */
  start?: ScoutLink;
}) {
  const [thread, setThread] = useState<Thread>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState(start?.day || start?.hub ? "Proposals" : "Chat");

  useEffect(() => {
    api
      .thread(threadId)
      .then(setThread)
      .catch((e: Error) => setError(e.message));
  }, [api, threadId]);

  // On the chat, show the latest message when one arrives. A link to a stretch question (#138) shows
  // that question instead, once, when the Brief first loads.
  const count = thread?.messages.length;
  const stretch = useRef(start?.stretch);
  useEffect(() => {
    if (!count || tab !== "Chat") return;
    const question = stretch.current && document.getElementById(`stretch-${stretch.current}`);
    stretch.current = undefined;
    if (question) question.scrollIntoView({ block: "center" });
    else window.scrollTo(0, document.body.scrollHeight);
  }, [count, tab]);

  const backLink = (
    <button type="button" onClick={back} className="text-sm font-semibold text-accent-text">
      ← All Briefs
    </button>
  );
  if (!thread) {
    return (
      <Content>
        {backLink}
        {error ? <Problem>{error}</Problem> : <Loading>Loading…</Loading>}
      </Content>
    );
  }

  const act = async (action: () => Promise<Thread>) => {
    setBusy(true);
    setError(undefined);
    try {
      setThread(await action());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const booked = () => {
    if (window.confirm("Mark this Brief as booked? It stops searching for good.")) void act(() => api.booked(threadId));
  };
  // Pause is undone with Resume, so only Booked is for good (#145). Resume needs no question: at worst
  // Scout refuses it, with the reasons in the chat.
  const pause = () => {
    if (window.confirm("Pause this Brief? It stops searching until you resume it.")) void act(() => api.pause(threadId));
  };

  // Only an ended Brief locks the chat. A paused one can still be changed, and approving a new version
  // resumes it.
  const ended = thread.status === "ended";
  const hasBrief = thread.approved_version !== null || thread.pending_version !== null;
  const chat = (
    <>
      <ol aria-label="Chat" className="mt-4 space-y-3">
        {thread.messages.map((m, i) => (
          <MessageView
            key={i}
            message={m}
            canApprove={!ended && !busy && m.card !== null && m.card.version === thread.pending_version}
            canAnswer={!ended && !busy}
            approve={(version) => act(() => api.approve(threadId, version))}
            answer={(number, yes) => act(() => api.answerStretch(threadId, number, yes ? "yes" : "no"))}
            seeProposals={() => {
              setTab("Proposals");
              window.scrollTo(0, 0);
            }}
          />
        ))}
      </ol>
      {!ended && (
        <Composer
          label="Message to Travel Scout"
          placeholder="Answer, or say what to change…"
          button="Send"
          send={async (text) => setThread(await api.say(threadId, text))}
        />
      )}
    </>
  );
  return (
    <Content>
      {backLink}
      <h2 className="mt-3 text-xl font-bold">{thread.title}</h2>
      <p className={`${hint} flex flex-wrap items-center gap-2`}>
        <StatusTag onPage>
          {ended ? `ended: ${thread.ended_because}` : thread.status}
          {thread.approved_version ? `, version ${thread.approved_version}` : ""}
        </StatusTag>
        <span>
          {thread.calls_a_day} calls a day, {thread.calls_used_today} used today
        </span>
      </p>
      {!ended && hasBrief && (
        <div className="mt-3 flex gap-2">
          <button type="button" disabled={busy} onClick={booked} className={smallButton}>
            Booked
          </button>
          {thread.status === "running" && (
            <button type="button" disabled={busy} onClick={pause} className={smallButton}>
              Pause
            </button>
          )}
          {thread.status === "paused" && (
            <button type="button" disabled={busy} onClick={() => act(() => api.resume(threadId))} className={smallButton}>
              Resume
            </button>
          )}
        </div>
      )}
      {error && <Problem>{error}</Problem>}
      <Tabs
        current={tab}
        onSelect={setTab}
        tabs={[
          { name: "Chat", content: chat },
          {
            name: "Proposals",
            content:
              thread.cash_days.length > 0 ? (
                <CashProposals days={thread.cash_days} pick={thread.cash_pick} startDay={start?.day} />
              ) : (
                <Proposals
                  api={api}
                  threadId={threadId}
                  days={thread.days}
                  picks={thread.picks}
                  lastBuildShort={thread.last_build_short}
                  startDay={start?.day}
                  startHub={start?.hub}
                  onCallsUsed={(used) => setThread({ ...thread, calls_used_today: used })}
                />
              ),
          },
        ]}
      />
    </Content>
  );
}

/** One message. Everything in it is Scout's text, shown as text (React never reads it as HTML). */
function MessageView(props: {
  message: Message;
  canApprove: boolean;
  canAnswer: boolean;
  approve: (version: number) => void;
  answer: (number: number, yes: boolean) => void;
  seeProposals: () => void;
}) {
  const m = props.message;
  const mine = m.kind === "planner";
  const stretch = m.stretch;
  return (
    <li
      id={stretch ? `stretch-${stretch.number}` : undefined}
      className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm ${mine ? "ml-auto bg-brand text-white" : "bg-white"}`}
    >
      <p className="whitespace-pre-wrap">{m.text}</p>
      {m.reasons.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-muted">
          {m.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
      {stretch &&
        (stretch.answer ? (
          <p className={hint}>Answered: {stretch.answer}</p>
        ) : (
          props.canAnswer && (
            <div className="mt-3 flex gap-2">
              <button type="button" onClick={() => props.answer(stretch.number, true)} className={smallButton}>
                Yes, up to {stretch.points_per_seat.toLocaleString("en-US")}
              </button>
              <button type="button" onClick={() => props.answer(stretch.number, false)} className={smallButton}>
                No
              </button>
            </div>
          )
        ))}
      {m.card && (
        <div className="mt-3 rounded-xl border border-line p-3">
          <h3 className="font-bold">Brief, version {m.card.version}</h3>
          <dl className="mt-2 space-y-1">
            {m.card.rows.map((row) => (
              <div key={row.label} className="grid grid-cols-[7rem_1fr] gap-2">
                <dt className="text-muted">{row.label}</dt>
                <dd className="whitespace-pre-wrap">{row.value}</dd>
              </div>
            ))}
          </dl>
          {props.canApprove && (
            <button type="button" onClick={() => props.approve(m.card!.version)} className={`mt-3 w-full ${primaryButton}`}>
              Approve version {m.card.version}
            </button>
          )}
        </div>
      )}
      {m.kind === "proposals" && (
        <button type="button" onClick={props.seeProposals} className={`mt-3 ${secondaryButton}`}>
          See Proposals
        </button>
      )}
    </li>
  );
}
