import { useEffect, useId, useState } from "react";
import { apiDelete, apiGet, apiSend, NotFound, Refused, SignedOut } from "./api";
import type { Auth } from "./auth";
import { card, fieldLabel, hint, input, label, primaryButton, Problem, secondaryButton, smallButton, textButton } from "./ui";

/** A Personal Note as its author sees it. */
type Note = { text: string; shared: boolean };

/** The API's answer about the Personal Notes on the Trip, a Stop or a Plan (see handler.py): what this person may see, and do. */
type Notes = {
  you: { id: string; canWrite: boolean };
  mine: Note | null;
  shared: { authorId: string; authorName: string; text: string; canDelete: boolean }[];
};

/** The heading level that fits where the notes are: on Home, a Stop's name, or a Plan's day. */
type Heading = "h2" | "h4" | "h5";

/**
 * The Personal Notes on the Trip (on everyone's Home), a Stop page or an open Plan (ADR 0009): your
 * own note on it, Private or Shared, which you can delete, and below it everyone else's Shared
 * notes, which the Conductor can delete but not edit. The API decides who may see and do what: a
 * Private note never reaches anyone but its author, and canWrite is false in a preview and once
 * deactivated.
 */
export function PersonalNotes({
  auth,
  path,
  on,
  heading: Heading = "h2",
  onSignedOut,
}: {
  auth: Auth;
  /** The notes' API path, like /api/trips/europe/notes or /api/trips/europe/stops/lisbon/notes. */
  path: string;
  /** What they're on, for the empty state: "the Trip", "this Stop", "this Plan". */
  on: string;
  heading?: Heading;
  onSignedOut: () => void;
}) {
  const sharedHeadingId = useId();
  const [notes, setNotes] = useState<Notes | null>(null);
  /** Each card says what went wrong in it: loading, saving your note, or deleting someone else's. */
  const [loadProblem, setLoadProblem] = useState<string | null>(null);
  const [saveProblem, setSaveProblem] = useState<string | null>(null);
  const [deleteProblem, setDeleteProblem] = useState<string | null>(null);

  useEffect(() => {
    apiGet<Notes>(auth, path)
      .then(setNotes)
      .catch((error) => (error instanceof SignedOut ? onSignedOut() : setLoadProblem("Couldn't load the notes.")));
  }, [auth, path, onSignedOut]);

  /** Saves your note (an empty one deletes it), and shows it as the API now has it. */
  async function save(note: Note): Promise<boolean> {
    setSaveProblem(null);
    try {
      const mine = await apiSend<Note | null>(auth, "PUT", `${path}/${notes!.you.id}`, note);
      setNotes((current) => current && { ...current, mine });
      return true;
    } catch (error) {
      if (error instanceof SignedOut) onSignedOut();
      else setSaveProblem(error instanceof Refused ? error.message : "That didn't save. Try again.");
      return false;
    }
  }

  /** You delete your own note. Not found means it's gone already: either way, there's no note now. */
  async function removeMine() {
    setSaveProblem(null);
    try {
      await apiDelete(auth, `${path}/${notes!.you.id}`);
      setNotes((current) => current && { ...current, mine: null });
    } catch (error) {
      if (error instanceof SignedOut) onSignedOut();
      else if (error instanceof NotFound) setNotes((current) => current && { ...current, mine: null });
      else setSaveProblem(error instanceof Refused ? error.message : "That didn't delete. Try again.");
    }
  }

  /** The Conductor deletes someone else's Shared note. Not found means it's gone already, or no longer
   * Shared: either way it's off the list, as it would be after a reload. */
  async function remove(authorId: string) {
    setDeleteProblem(null);
    const drop = () => setNotes((current) => current && { ...current, shared: current.shared.filter((n) => n.authorId !== authorId) });
    try {
      await apiDelete(auth, `${path}/${authorId}`);
      drop();
    } catch (error) {
      if (error instanceof SignedOut) onSignedOut();
      else if (error instanceof NotFound) drop();
      else setDeleteProblem(error instanceof Refused ? error.message : "That didn't delete. Try again.");
    }
  }

  if (!notes) return loadProblem ? <Problem>{loadProblem}</Problem> : null;

  return (
    <>
      <YourNote
        note={notes.mine}
        on={on}
        heading={Heading}
        canWrite={notes.you.canWrite}
        onSave={save}
        onDelete={removeMine}
        problem={saveProblem}
      />
      {notes.shared.length > 0 && (
        <section aria-labelledby={sharedHeadingId} className={`mt-4 ${card} text-sm`}>
          <Heading id={sharedHeadingId} className={label}>
            Shared by others
          </Heading>
          <ul className="mt-2 divide-y divide-line">
            {notes.shared.map((note) => (
              <li key={note.authorId} className="py-3">
                <div className="flex items-start gap-2">
                  <div className="flex-1">
                    <p className="font-semibold">{note.authorName}</p>
                    <p className="mt-1 whitespace-pre-wrap">{note.text}</p>
                  </div>
                  {note.canDelete && (
                    <button
                      type="button"
                      aria-label={`Delete ${note.authorName}'s note`}
                      onClick={() => {
                        if (window.confirm(`Delete ${note.authorName}'s note? It'll be gone for everyone, ${note.authorName} included.`)) remove(note.authorId);
                      }}
                      className={`shrink-0 ${smallButton}`}
                    >
                      Delete
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {deleteProblem && <Problem>{deleteProblem}</Problem>}
        </section>
      )}
    </>
  );
}

function YourNote({
  note,
  on,
  heading: Heading,
  canWrite,
  onSave,
  onDelete,
  problem,
}: {
  note: Note | null;
  on: string;
  heading: Heading;
  canWrite: boolean;
  onSave: (note: Note) => Promise<boolean>;
  onDelete: () => Promise<void>;
  problem: string | null;
}) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const headingId = useId();

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    const saved = await onSave({ text: String(form.get("text")), shared: form.get("shared") === "on" });
    setBusy(false);
    if (saved) setEditing(false);
  }

  return (
    <section aria-labelledby={headingId} className={`mt-4 ${card} text-sm`}>
      <Heading id={headingId} className={label}>
        Your note
      </Heading>
      {editing ? (
        <form onSubmit={submit} className="mt-2">
          <label className={fieldLabel}>
            Note
            <textarea name="text" defaultValue={note?.text} maxLength={2000} rows={4} className={input} />
          </label>
          <label className="mt-3 flex items-center gap-2 font-semibold">
            <input name="shared" type="checkbox" defaultChecked={note?.shared ?? false} />
            Share with everyone on the Trip
          </label>
          <div className="mt-4 flex items-center gap-2">
            <button type="submit" disabled={busy} className={`flex-1 ${primaryButton}`}>
              Save
            </button>
            <button type="button" onClick={() => setEditing(false)} className={textButton}>
              Cancel
            </button>
          </div>
        </form>
      ) : note ? (
        <>
          <p className="mt-2 whitespace-pre-wrap">{note.text}</p>
          <p className={hint}>{note.shared ? "Shared with everyone on the Trip." : "Private: only you can see this."}</p>
          {canWrite && (
            <div className="mt-3 flex gap-2">
              {/* Not while a switch is saving: the form would start from the note as it was, and undo the switch. */}
              <button type="button" disabled={busy} onClick={() => setEditing(true)} className={`${smallButton} disabled:opacity-60`}>
                Edit
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  await onSave({ ...note, shared: !note.shared });
                  setBusy(false);
                }}
                className={`${smallButton} disabled:opacity-60`}
              >
                {note.shared ? "Make it private" : "Share it"}
              </button>
              <button
                type="button"
                disabled={busy}
                aria-label="Delete your note"
                onClick={async () => {
                  if (!window.confirm(`Delete your note on ${on}?`)) return;
                  setBusy(true);
                  await onDelete();
                  setBusy(false);
                }}
                className={`${smallButton} disabled:opacity-60`}
              >
                Delete
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <p className={hint}>
            {canWrite ? "Something just for you, like a booking reference, or share it with everyone on the Trip." : `No note on ${on}.`}
          </p>
          {canWrite && (
            <button type="button" onClick={() => setEditing(true)} className={`mt-3 w-full ${secondaryButton}`}>
              Add a note
            </button>
          )}
        </>
      )}
      {problem && <Problem>{problem}</Problem>}
    </section>
  );
}
