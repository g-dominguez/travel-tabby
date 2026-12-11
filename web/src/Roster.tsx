import { type FormEvent, useState } from "react";
import { apiSend, Refused } from "./api";
import type { Auth } from "./auth";
import type { RosterTraveler, Trip } from "./trips";

const input = "mt-1 w-full rounded border border-line bg-white px-3 py-2";
const smallButton = "rounded border border-line bg-white px-2 py-1 text-xs";

/** Who is on the Trip, as a Traveler sees it: the names of active Travelers, each under their initial. */
export function TravelerRoster({ trip }: { trip: Trip }) {
  return (
    <ul aria-label="Travelers" className="mt-3 grid grid-cols-3 gap-3">
      {trip.roster.map((traveler, i) => (
        <li
          key={i}
          // The initial is drawn by CSS from data-initial, so it isn't read out or counted as part of the name.
          data-initial={traveler.name.charAt(0).toUpperCase()}
          className="flex flex-col items-center gap-1 text-center text-sm before:flex before:h-12 before:w-12 before:items-center before:justify-center before:rounded-full before:bg-brand before:text-lg before:font-bold before:text-white before:content-[attr(data-initial)]"
        >
          {traveler.name}
        </li>
      ))}
    </ul>
  );
}

/**
 * Who is on the Trip, as its Conductor sees it: everyone with their email and
 * status. The Conductor can add, rename, deactivate and reactivate them.
 * Nobody can be removed.
 */
export function Roster({ auth, trip, onChanged }: { auth: Auth; trip: Trip; onChanged: (trip: Trip) => void }) {
  const [problem, setProblem] = useState<string | null>(null);

  if (!trip.travelers) {
    return (
      <>
        <h3 className="mt-6 text-sm font-medium">Travelers</h3>
        <TravelerRoster trip={trip} />
      </>
    );
  }
  const { travelers } = trip;

  /** Send a change; show the API's reason if it's refused. Resolves true when it worked. */
  async function send(method: "POST" | "PATCH", path: string, body: object): Promise<boolean> {
    setProblem(null);
    try {
      onChanged(await apiSend<Trip>(auth, method, `/api/trips/${trip.id}/travelers${path}`, body));
      return true;
    } catch (error) {
      setProblem(error instanceof Refused ? error.message : "Couldn't save right now. Try again in a minute.");
      return false;
    }
  }

  return (
    <>
      <h3 className="mt-6 text-sm font-medium">Travelers</h3>
      <ul aria-label="Travelers" className="mt-1 divide-y divide-line">
        {travelers.map((traveler) => (
          <TravelerRow key={traveler.id} traveler={traveler} send={send} />
        ))}
      </ul>
      {problem && (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {problem}
        </p>
      )}
      <AddTraveler add={(name, email) => send("POST", "", { name, email })} />
    </>
  );
}

function TravelerRow({
  traveler,
  send,
}: {
  traveler: RosterTraveler;
  send: (method: "PATCH", path: string, body: object) => Promise<boolean>;
}) {
  const [renaming, setRenaming] = useState(false);
  const change = (body: object) => send("PATCH", `/${traveler.id}`, body);
  const detail = [traveler.email, traveler.isConductor && "Conductor", !traveler.active && "Deactivated"];

  if (renaming) {
    async function save(event: FormEvent<HTMLFormElement>) {
      event.preventDefault();
      const name = String(new FormData(event.currentTarget).get("name") ?? "").trim();
      if (await change({ name })) setRenaming(false);
    }
    return (
      <li className="py-2">
        <form onSubmit={save} className="flex items-end gap-2">
          <label className="flex-1 text-sm">
            New name for {traveler.name}
            <input name="name" defaultValue={traveler.name} maxLength={100} autoFocus className={input} />
          </label>
          <button type="submit" className="rounded bg-brand px-3 py-2 text-sm text-white">
            Save name
          </button>
          <button type="button" onClick={() => setRenaming(false)} className="py-2 text-sm underline">
            Cancel
          </button>
        </form>
      </li>
    );
  }

  return (
    <li className="flex items-center gap-2 py-2">
      <div className={`flex-1 ${traveler.active ? "" : "text-muted"}`}>
        <span data-name>{traveler.name}</span>
        <span data-detail className="block text-xs text-muted">
          {detail.filter(Boolean).join(" · ")}
        </span>
      </div>
      <button type="button" aria-label={`Rename ${traveler.name}`} onClick={() => setRenaming(true)} className={smallButton}>
        Rename
      </button>
      {/* The Conductor can't deactivate themselves. */}
      {!traveler.isConductor && (
        <button
          type="button"
          aria-label={`${traveler.active ? "Deactivate" : "Reactivate"} ${traveler.name}`}
          onClick={() => change({ active: !traveler.active })}
          className={smallButton}
        >
          {traveler.active ? "Deactivate" : "Reactivate"}
        </button>
      )}
    </li>
  );
}

function AddTraveler({ add }: { add: (name: string, email: string) => Promise<boolean> }) {
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const text = (name: string) => String(fields.get(name) ?? "").trim();
    setBusy(true);
    if (await add(text("name"), text("email"))) form.reset();
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="mt-4 rounded border border-line bg-white p-3">
      <h4 className="text-sm font-medium">Add a Traveler</h4>
      <label className="mt-2 block text-sm">
        Name
        <input name="name" maxLength={100} autoComplete="off" className={input} />
      </label>
      <label className="mt-2 block text-sm">
        Email
        <input name="email" type="email" autoComplete="off" className={input} />
      </label>
      <p className="mt-2 text-xs text-muted">
        No email is sent. Share the app link with them yourself; they sign in with a code sent to this address.
      </p>
      <button
        type="submit"
        disabled={busy}
        className="mt-3 w-full rounded bg-brand px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
      >
        Add Traveler
      </button>
    </form>
  );
}
