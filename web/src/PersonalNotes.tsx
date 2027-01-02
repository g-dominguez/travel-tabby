import { useEffect, useId, useMemo, useState } from "react";
import { NotFound, type NotesTarget, Refused, SignedOut, type TripCalls } from "./tripApi";
import { localToday } from "./today";
import { card, fieldLabel, input, label, primaryButton, Problem, textButton } from "./ui";
import { formatDay } from "./trips";

/** A Personal Note on the Notes timeline, as the API sends it (see handler.py). */
export type Note = {
  id: string;
  authorId: string;
  authorName: string;
  text: string;
  shared: boolean;
  /** When it was written. Null for a note from before the timeline (ADR 0010): it has no time, and comes first. */
  writtenAt: string | null;
  canEdit: boolean;
  canDelete: boolean;
};

/** The API's answer about the Personal Notes on the Trip, a Stop or a Plan: the timeline, oldest first, and what this person may do. */
export type Notes = { you: { id: string; canWrite: boolean }; notes: Note[] };

/** The heading level that fits where the notes are: on Home, a Stop's name, or a Plan's day. */
type Heading = "h2" | "h4" | "h5";

/** The heading level for each day, one below the section's own. */
const DAY_HEADING = { h2: "h3", h4: "h5", h5: "h6" } as const;

/** How many notes show at first: the most recent ones. */
const RECENT = 5;

/** A note's text past its first line folds once it's longer than this, so a long one doesn't fill the screen. */
const FOLD_AFTER = 200;

/**
 * The Notes timeline on the Trip (on everyone's Home), a Stop page or an open Plan (ADR 0010):
 * everyone's Shared Personal Notes and your own Private ones, oldest first and grouped by day,
 * with "Add a note" at the bottom. Only the 5 most recent show at first. You edit, switch and
 * delete your own; the Conductor can delete someone else's Shared one. The API decides who may
 * see and do what: a Private note never reaches anyone but its author, and canWrite is false in a
 * preview and once deactivated.
 */
export function PersonalNotes({
  api,
  target,
  on,
  heading: Heading = "h2",
  onSignedOut,
}: {
  api: TripCalls;
  /** Whose notes: the Trip's, or one Stop's or Plan's. */
  target: NotesTarget;
  /** What they're on, for the empty state: "the Trip", "this Stop", "this Plan". */
  on: string;
  heading?: Heading;
  onSignedOut: () => void;
}) {
  const headingId = useId();
  const [timeline, setTimeline] = useState<Notes | null>(null);
  const [loadProblem, setLoadProblem] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  /** The note being saved or deleted, if any: its buttons wait until that's done. */
  const [busy, setBusy] = useState<string | null>(null);
  // Kept while the target's parts stay the same: a parent passes a new but equal target each render,
  // and that mustn't load the notes again.
  const targetId = target.on === "trip" ? null : target.id;
  const notesApi = useMemo(() => api.notes(target), [api, target.on, targetId]);

  useEffect(() => {
    notesApi
      .list()
      .then(setTimeline)
      .catch((error) => (error instanceof SignedOut ? onSignedOut() : setLoadProblem("Couldn't load the notes.")));
  }, [notesApi, onSignedOut]);

  function failed(error: unknown, fallback: string) {
    if (error instanceof SignedOut) onSignedOut();
    else setProblem(error instanceof Refused ? error.message : fallback);
  }

  function replaceNote(note: Note) {
    setTimeline((current) => current && { ...current, notes: current.notes.map((n) => (n.id === note.id ? note : n)) });
  }

  function dropNote(id: string) {
    setTimeline((current) => current && { ...current, notes: current.notes.filter((n) => n.id !== id) });
  }

  async function add(text: string, shared: boolean): Promise<boolean> {
    setProblem(null);
    try {
      const note = await notesApi.add({ text, shared });
      setTimeline((current) => current && { ...current, notes: [...current.notes, note] });
      return true;
    } catch (error) {
      failed(error, "That didn't save. Try again.");
      return false;
    }
  }

  /** Saves a note's new text or Shared setting. It keeps its place: the API keeps when it was written. */
  async function save(note: Note, change: { text: string; shared: boolean }): Promise<boolean> {
    setProblem(null);
    setBusy(note.id);
    try {
      replaceNote(await notesApi.edit(note.id, change));
      return true;
    } catch (error) {
      failed(error, "That didn't save. Try again.");
      return false;
    } finally {
      setBusy(null);
    }
  }

  /** Not found means it's gone already, or no longer Shared: either way it's off the timeline, as it would be after a reload. */
  async function remove(note: Note) {
    setProblem(null);
    setBusy(note.id);
    try {
      await notesApi.delete(note.id);
      dropNote(note.id);
    } catch (error) {
      if (error instanceof NotFound) dropNote(note.id);
      else failed(error, "That didn't delete. Try again.");
    } finally {
      setBusy(null);
    }
  }

  if (!timeline) return loadProblem ? <Problem>{loadProblem}</Problem> : null;

  const { notes, you } = timeline;
  const shown = showAll ? notes : notes.slice(-RECENT);
  const earlier = notes.length - shown.length;
  const DayHeading = DAY_HEADING[Heading];

  return (
    <section aria-labelledby={headingId} className={`mt-4 ${card} text-sm`}>
      <Heading id={headingId} className={label}>
        Notes
      </Heading>
      {earlier > 0 && (
        <button type="button" onClick={() => setShowAll(true)} className={`mx-auto mt-2 block ${textButton}`}>
          Show {earlier} earlier {earlier === 1 ? "note" : "notes"}
        </button>
      )}
      {notes.length === 0 ? (
        <p className="mt-2 text-muted">No notes on {on} yet.</p>
      ) : (
        <ol className="mt-2">
          {shown.map((note, i) => {
            const day = note.writtenAt && dayOf(note.writtenAt);
            const previous = shown[i - 1]?.writtenAt;
            const newDay = day && (!previous || dayOf(previous) !== day);
            return (
              <li key={note.id}>
                {newDay && <DayHeading className="mb-1 mt-3 text-center text-[11px] font-bold text-muted">{formatDay(day)}</DayHeading>}
                <TimelineNote
                  note={note}
                  busy={busy === note.id}
                  onSave={(change) => save(note, change)}
                  onDelete={() => {
                    const sure = note.authorId === you.id
                      ? `Delete your note “${titleOf(note.text)}”?`
                      : `Delete ${note.authorName}'s note? It'll be gone for everyone, ${note.authorName} included.`;
                    if (window.confirm(sure)) remove(note);
                  }}
                />
              </li>
            );
          })}
        </ol>
      )}
      {problem && <Problem>{problem}</Problem>}
      {you.canWrite && <AddNote onAdd={add} />}
    </section>
  );
}

/** The day a note was written, like 2027-06-03, on the reader's own calendar. */
function dayOf(writtenAt: string): string {
  return localToday(new Date(writtenAt));
}

/** "9:12 AM", the time a note was written on the reader's own clock. Made on each call so it follows the reader's time zone. */
function timeOf(writtenAt: string): string {
  return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(new Date(writtenAt));
}

function titleOf(text: string): string {
  return text.split("\n", 1)[0];
}

function TimelineNote({
  note,
  busy,
  onSave,
  onDelete,
}: {
  note: Note;
  busy: boolean;
  onSave: (change: { text: string; shared: boolean }) => Promise<boolean>;
  onDelete: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(false);
  const [title, ...lines] = note.text.split("\n");
  const rest = lines.join("\n").trim();
  const long = rest.length > FOLD_AFTER;
  const mine = note.canEdit;
  const action = "rounded-full px-2 py-1.5 text-xs font-semibold text-muted disabled:opacity-60";

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = String(new FormData(event.currentTarget).get("text"));
    if (await onSave({ text, shared: note.shared })) setEditing(false);
  }

  return (
    <article className={`rounded-2xl border px-3 py-2 ${note.shared ? "border-transparent" : "border-dashed border-line bg-bg/50"}`}>
      <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
        <span className="font-bold text-brand">{note.authorName}</span>
        {note.writtenAt && <time dateTime={note.writtenAt}>{timeOf(note.writtenAt)}</time>}
        {!note.shared && (
          <span className="inline-flex items-center gap-1 font-semibold">
            <svg aria-hidden="true" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <rect x="5" y="11" width="14" height="10" rx="2" />
              <path d="M8 11V7a4 4 0 0 1 8 0v4" />
            </svg>
            Private, only you
          </span>
        )}
      </p>
      {editing ? (
        <form onSubmit={submit} className="mt-2">
          <label className={fieldLabel}>
            Note
            <textarea name="text" defaultValue={note.text} required maxLength={2000} rows={4} className={input} />
          </label>
          <div className="mt-3 flex items-center gap-2">
            <button type="submit" disabled={busy} className={`flex-1 ${primaryButton}`}>
              Save
            </button>
            <button type="button" onClick={() => setEditing(false)} className={textButton}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <>
          <p className="mt-1">
            <strong>{title}</strong>
          </p>
          {rest && <p className="mt-0.5 whitespace-pre-wrap">{long && !open ? `${rest.slice(0, FOLD_AFTER - 40).trimEnd()}…` : rest}</p>}
          {long && (
            <button type="button" onClick={() => setOpen(!open)} className="py-1 text-xs font-semibold text-accent-text">
              {open ? "Show less" : "Show more"}
            </button>
          )}
          {(mine || note.canDelete) && (
            <div className="mt-1 flex flex-wrap gap-1">
              {mine && (
                <>
                  <button type="button" disabled={busy} onClick={() => setEditing(true)} className={action}>
                    Edit
                  </button>
                  <button type="button" disabled={busy} onClick={() => onSave({ text: note.text, shared: !note.shared })} className={action}>
                    {note.shared ? "Make it private" : "Share it"}
                  </button>
                </>
              )}
              {note.canDelete && (
                <button type="button" disabled={busy} aria-label={mine ? undefined : `Delete ${note.authorName}'s note`} onClick={onDelete} className={action}>
                  Delete
                </button>
              )}
            </div>
          )}
        </>
      )}
    </article>
  );
}

/** "Add a note" at the bottom of the timeline. A new note starts Private unless it's shared with the Trip. */
function AddNote({ onAdd }: { onAdd: (text: string, shared: boolean) => Promise<boolean> }) {
  const [text, setText] = useState("");
  const [shared, setShared] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const added = await onAdd(text, shared);
    setBusy(false);
    if (added) {
      setText("");
      setShared(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-4 border-t border-line pt-3">
      <label className={fieldLabel}>
        Add a note
        <textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="First line is the title"
          maxLength={2000}
          rows={2}
          className={input}
        />
      </label>
      <div className="mt-2 flex items-center justify-between gap-2">
        <label className="flex items-center gap-2 font-semibold">
          <input type="checkbox" checked={shared} onChange={(event) => setShared(event.target.checked)} />
          Share it with the Trip
        </label>
        <button type="submit" disabled={busy || !text.trim()} className={`${primaryButton} disabled:opacity-60`}>
          Add
        </button>
      </div>
    </form>
  );
}
