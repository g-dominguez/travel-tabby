import { useEffect, useId, useState } from "react";
import { apiDelete, apiGet, apiSend, NotFound, Refused, SignedOut } from "./api";
import type { Auth } from "./auth";
import { card, fieldLabel, hint, input, label, primaryButton, Problem, smallButton, textButton } from "./ui";

/** One of your own Checklist items, as its author sees it. */
type Item = { id: string; text: string; shared: boolean; ticked: boolean };

/** The API's answer about the Checklist (see handler.py): what this person may see, and do. */
type Checklist = {
  you: { id: string; canWrite: boolean };
  mine: Item[];
  shared: { id: string; authorId: string; authorName: string; text: string; ticked: boolean; canDelete: boolean }[];
};

/**
 * Your own Checklist on the Trip tab (ADR 0009): your items, each Private or Shared, which only you
 * change or tick, and below them everyone else's Shared items, read-only. The API decides who may
 * see and do what: a Private item never reaches anyone but its author, and canWrite is false in a
 * preview and once deactivated.
 */
export function Checklist({ auth, tripId, onSignedOut }: { auth: Auth; tripId: string; onSignedOut: () => void }) {
  const path = `/api/trips/${tripId}/checklist`;
  const headingId = useId();
  const [checklist, setChecklist] = useState<Checklist | null>(null);
  const [loadProblem, setLoadProblem] = useState<string | null>(null);
  /** Each part says what went wrong in it: your own list, or deleting someone else's item. */
  const [problem, setProblem] = useState<string | null>(null);
  const [sharedProblem, setSharedProblem] = useState<string | null>(null);
  const sharedHeadingId = useId();

  useEffect(() => {
    apiGet<Checklist>(auth, path)
      .then(setChecklist)
      .catch((error) => (error instanceof SignedOut ? onSignedOut() : setLoadProblem("Couldn't load the checklist.")));
  }, [auth, path, onSignedOut]);

  /** Runs one write, saying what went wrong if it didn't work. */
  async function write(run: () => Promise<void>, failed: string): Promise<boolean> {
    setProblem(null);
    try {
      await run();
      return true;
    } catch (error) {
      if (error instanceof SignedOut) onSignedOut();
      else setProblem(error instanceof Refused ? error.message : failed);
      return false;
    }
  }

  function add(text: string, shared: boolean) {
    return write(async () => {
      const item = await apiSend<Item>(auth, "POST", path, { text, shared });
      setChecklist((current) => current && { ...current, mine: [...current.mine, item] });
    }, "That didn't save. Try again.");
  }

  /** Saves all of one of your items again: its text, Shared or Private, and its tick. */
  function change(item: Item) {
    return write(async () => {
      const saved = await apiSend<Item>(auth, "PUT", `${path}/${item.id}`, { text: item.text, shared: item.shared, ticked: item.ticked });
      setChecklist((current) => current && { ...current, mine: current.mine.map((i) => (i.id === saved.id ? saved : i)) });
    }, "That didn't save. Try again.");
  }

  /** Deletes one of your items, or, by the Conductor, someone else's Shared one. Not found means it's gone
   * already, or no longer Shared: either way it's off the list, as it would be after a reload. */
  async function remove(id: string, onProblem: (problem: string | null) => void): Promise<boolean> {
    onProblem(null);
    try {
      await apiDelete(auth, `${path}/${id}`);
    } catch (error) {
      if (error instanceof SignedOut) onSignedOut();
      else if (!(error instanceof NotFound)) onProblem(error instanceof Refused ? error.message : "That didn't delete. Try again.");
      if (!(error instanceof NotFound)) return false;
    }
    setChecklist(
      (current) => current && { ...current, mine: current.mine.filter((i) => i.id !== id), shared: current.shared.filter((i) => i.id !== id) },
    );
    return true;
  }

  if (!checklist) return loadProblem ? <Problem>{loadProblem}</Problem> : null;

  return (
    <section aria-labelledby={headingId} className={`mt-4 ${card} text-sm`}>
      <h2 id={headingId} className={label}>
        Your checklist
      </h2>
      {checklist.mine.length === 0 && (
        <p className={hint}>{checklist.you.canWrite ? "Things you need to do before the Trip. Share any the group should see." : "Nothing on this checklist."}</p>
      )}
      <ul className="mt-2 divide-y divide-line">
        {checklist.mine.map((item) => (
          <MyItem key={item.id} item={item} canWrite={checklist.you.canWrite} onChange={change} onDelete={() => remove(item.id, setProblem)} />
        ))}
      </ul>
      {checklist.you.canWrite && <AddItem onAdd={add} />}
      {problem && <Problem>{problem}</Problem>}
      {checklist.shared.length > 0 && (
        <section aria-labelledby={sharedHeadingId} className="mt-5 border-t border-line pt-4">
          <h3 id={sharedHeadingId} className={label}>
            Shared by others
          </h3>
          <ul className="mt-2 divide-y divide-line">
            {checklist.shared.map((item) => (
              <li key={item.id} className="flex items-start gap-2 py-2">
                <div className="flex-1">
                  <p className={item.ticked ? "text-muted line-through" : ""}>{item.text}</p>
                  <p className={hint}>
                    {item.authorName} · {item.ticked ? "Done" : "Not done yet"}
                  </p>
                </div>
                {item.canDelete && (
                  <button
                    type="button"
                    aria-label={`Delete ${item.authorName}'s item: ${item.text}`}
                    onClick={() => {
                      if (window.confirm(`Delete "${item.text}"? It'll be gone for everyone, ${item.authorName} included.`)) remove(item.id, setSharedProblem);
                    }}
                    className={`shrink-0 ${smallButton}`}
                  >
                    Delete
                  </button>
                )}
              </li>
            ))}
          </ul>
          {sharedProblem && <Problem>{sharedProblem}</Problem>}
        </section>
      )}
    </section>
  );
}

/** One of your own items: tick it, or edit, share or delete it. Read-only when you can't write. */
function MyItem({
  item,
  canWrite,
  onChange,
  onDelete,
}: {
  item: Item;
  canWrite: boolean;
  onChange: (item: Item) => Promise<boolean>;
  onDelete: () => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const textId = useId();

  /** One write at a time on an item, so a tick on its way can't be undone by an edit that started from before it. */
  async function run(write: () => Promise<boolean>) {
    setBusy(true);
    const done = await write();
    setBusy(false);
    return done;
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const saved = await run(() => onChange({ ...item, text: String(fields.get("text")), shared: fields.get("shared") === "on" }));
    if (saved) setEditing(false);
  }

  if (editing) {
    return (
      <li className="py-3">
        <form onSubmit={submit}>
          <label className={fieldLabel} htmlFor={textId}>
            Item
          </label>
          <input id={textId} name="text" required maxLength={200} defaultValue={item.text} className={input} />
          <label className="mt-2 flex items-center gap-2 font-semibold">
            <input name="shared" type="checkbox" defaultChecked={item.shared} />
            Shared with everyone on the Trip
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
      </li>
    );
  }

  return (
    <li className="flex items-center gap-2 py-2">
      <label className={`flex flex-1 items-center gap-2 ${item.ticked ? "text-muted line-through" : ""}`}>
        <input type="checkbox" checked={item.ticked} disabled={!canWrite || busy} onChange={() => run(() => onChange({ ...item, ticked: !item.ticked }))} />
        {item.text}
      </label>
      <span className="text-xs text-muted">{item.shared ? "Shared" : "Private"}</span>
      {canWrite && (
        <>
          <button type="button" aria-label={`Edit ${item.text}`} disabled={busy} onClick={() => setEditing(true)} className={`${smallButton} disabled:opacity-60`}>
            Edit
          </button>
          <button type="button" aria-label={`Delete ${item.text}`} disabled={busy} onClick={() => run(onDelete)} className={`${smallButton} disabled:opacity-60`}>
            Delete
          </button>
        </>
      )}
    </li>
  );
}

function AddItem({ onAdd }: { onAdd: (text: string, shared: boolean) => Promise<boolean> }) {
  const [busy, setBusy] = useState(false);
  const textId = useId();

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    setBusy(true);
    const added = await onAdd(String(fields.get("text")), fields.get("shared") === "on");
    setBusy(false);
    if (added) form.reset();
  }

  return (
    <form onSubmit={submit} className="mt-3">
      <label className="sr-only" htmlFor={textId}>
        New item
      </label>
      <div className="flex gap-2">
        <input id={textId} name="text" required maxLength={200} placeholder="Add an item" className={`flex-1 ${input} mt-0`} />
        <button type="submit" disabled={busy} className={primaryButton}>
          Add
        </button>
      </div>
      <label className="mt-2 flex items-center gap-2 font-semibold">
        <input name="shared" type="checkbox" />
        Share with everyone on the Trip
      </label>
    </form>
  );
}
