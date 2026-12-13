import { type FormEvent, useState } from "react";
import { apiDelete, apiSend, Refused } from "./api";
import type { Auth } from "./auth";
import { SIGN_IN_LABELS, type RosterTraveler, type Trip } from "./trips";
import { card, fieldLabel, hint, input, label, primaryButton, Problem, smallButton, textButton } from "./ui";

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
 * Who is on the Trip, as its Conductor sees it: a card with everyone's email and status, then a
 * card to add a Traveler. The Conductor can add, rename, deactivate and reactivate them, and
 * add or change their email (except their own: they sign in with it). A deactivated Traveler
 * with no Shares or Repayments can be deleted; the API says what's in the way otherwise.
 */
export function Roster({ auth, trip, onChanged }: { auth: Auth; trip: Trip; onChanged: (trip: Trip) => void }) {
  const [problem, setProblem] = useState<string | null>(null);

  if (!trip.travelers) {
    return (
      <section aria-labelledby="travelers" className={card}>
        <h2 id="travelers" className={label}>
          Travelers
        </h2>
        <TravelerRoster trip={trip} />
      </section>
    );
  }
  const { travelers } = trip;

  /** Send a change; show the API's reason if it's refused. Resolves true when it worked. */
  async function send(method: "POST" | "PATCH" | "DELETE", path: string, body?: object): Promise<boolean> {
    setProblem(null);
    const url = `/api/trips/${trip.id}/travelers${path}`;
    try {
      // Every roster change, a delete included, answers with the whole Trip as it now is.
      onChanged(method === "DELETE" ? ((await apiDelete(auth, url)) as Trip) : await apiSend<Trip>(auth, method, url, body!));
      return true;
    } catch (error) {
      setProblem(error instanceof Refused ? error.message : "Couldn't save right now. Try again in a minute.");
      return false;
    }
  }

  return (
    <>
      <section aria-labelledby="travelers" className={card}>
        <h2 id="travelers" className={label}>
          Travelers
        </h2>
        <ul aria-label="Travelers" className="mt-2 divide-y divide-line">
          {travelers.map((traveler) => (
            <TravelerRow key={traveler.id} traveler={traveler} send={send} />
          ))}
        </ul>
        {problem && <Problem>{problem}</Problem>}
      </section>
      <AddTraveler add={(name, email) => send("POST", "", { name, email })} />
    </>
  );
}

function TravelerRow({
  traveler,
  send,
}: {
  traveler: RosterTraveler;
  send: (method: "PATCH" | "DELETE", path: string, body?: object) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState<"name" | "email" | null>(null);
  const change = (body: object) => send("PATCH", `/${traveler.id}`, body);
  // The Conductor is always signed in, so says Conductor instead.
  const detail = [
    traveler.email,
    traveler.isConductor ? "Conductor" : SIGN_IN_LABELS[traveler.signIn],
    !traveler.active && "Deactivated",
  ];

  if (editing) {
    async function save(event: FormEvent<HTMLFormElement>) {
      event.preventDefault();
      const value = String(new FormData(event.currentTarget).get("value") ?? "").trim();
      if (await change({ [editing!]: value })) setEditing(null);
    }
    const field =
      editing === "name"
        ? { label: `New name for ${traveler.name}`, value: traveler.name, type: "text", maxLength: 100 }
        : { label: `Email for ${traveler.name}`, value: traveler.email ?? "", type: "email", maxLength: 254 };
    return (
      <li className="py-3">
        <form onSubmit={save}>
          <label className={fieldLabel}>
            {field.label}
            <input
              name="value"
              type={field.type}
              defaultValue={field.value}
              maxLength={field.maxLength}
              autoComplete="off"
              autoFocus
              className={input}
            />
          </label>
          <div className="mt-2 flex items-center gap-2">
            <button type="submit" className={`flex-1 ${primaryButton}`}>
              Save {editing}
            </button>
            <button type="button" onClick={() => setEditing(null)} className={textButton}>
              Cancel
            </button>
          </div>
        </form>
      </li>
    );
  }

  return (
    <li className="flex items-center gap-2 py-3 text-sm">
      <div className={`min-w-0 flex-1 ${traveler.active ? "" : "text-muted"}`}>
        <span data-name className="font-semibold">
          {traveler.name}
        </span>
        <span data-detail className="block break-words text-xs text-muted">
          {detail.filter(Boolean).join(" · ")}
        </span>
      </div>
      <button type="button" aria-label={`Rename ${traveler.name}`} onClick={() => setEditing("name")} className={smallButton}>
        Rename
      </button>
      {/* Anyone who has signed in, the Conductor included, signs in with their email: changing it would cut them off. */}
      {traveler.signIn !== "signedIn" && (
        <button
          type="button"
          aria-label={`${traveler.email ? "Change" : "Add"} email for ${traveler.name}`}
          onClick={() => setEditing("email")}
          className={smallButton}
        >
          Email
        </button>
      )}
      {/* The Conductor can't deactivate themselves. */}
      {!traveler.isConductor && (
        <button
          type="button"
          aria-label={`${traveler.active ? "Deactivate" : "Reactivate"} ${traveler.name}`}
          onClick={() => {
            // Nothing is lost and Reactivate undoes it, but the Conductor wants to be asked first (#50).
            const ask = `Deactivate ${traveler.name}? They keep their Shares and can still sign in, but can't be added to new Expenses or get new Repayments. You can reactivate them later.`;
            if (traveler.active && !window.confirm(ask)) return;
            change({ active: !traveler.active });
          }}
          className={smallButton}
        >
          {traveler.active ? "Deactivate" : "Reactivate"}
        </button>
      )}
      {/* Only once deactivated: the Conductor is never deactivated, so never deleted either. */}
      {!traveler.active && (
        <button
          type="button"
          aria-label={`Delete ${traveler.name}`}
          onClick={() => {
            const ask = `Delete ${traveler.name}? They'll be gone from this Trip for good. Only someone added by mistake, with no Shares or Repayments, can be deleted.`;
            if (window.confirm(ask)) send("DELETE", `/${traveler.id}`);
          }}
          className={smallButton}
        >
          Delete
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
    <form onSubmit={submit} className={`mt-4 ${card}`}>
      <h2 className={label}>Add a Traveler</h2>
      <label className={`mt-3 ${fieldLabel}`}>
        Name
        <input name="name" maxLength={100} autoComplete="off" className={input} />
      </label>
      <label className={`mt-4 ${fieldLabel}`}>
        Email
        <input name="email" type="email" autoComplete="off" className={input} />
      </label>
      <p className={hint}>
        No email is sent. Share the app link with them yourself; they sign in with a code sent to this address. Don't
        have it yet? Leave it blank and add it later.
      </p>
      <button type="submit" disabled={busy} className={`mt-4 w-full ${primaryButton}`}>
        Add Traveler
      </button>
    </form>
  );
}
