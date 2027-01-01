import { type ReactNode, useState } from "react";
import { Logo } from "./Cat";

/**
 * Every page: a dark header with the cat logo, the open Trip's name and dates (or the app's
 * name) and, once someone's signed in, who it is, over the page's content. `beside` sits next to
 * Sign out: the Trips | Scout switch, for a Conductor who can use Travel Scout.
 */
export function Shell({
  title,
  subtitle,
  email,
  onSignOut,
  beside,
  children,
}: {
  title: string;
  subtitle?: string;
  email?: string;
  onSignOut?: () => void;
  beside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-bg text-brand">
      <header className="bg-brand text-white">
        <div className="mx-auto max-w-md px-5 pb-4 pt-4">
          <div className="flex items-center gap-3">
            <Logo />
            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold leading-tight">{title}</h1>
              {subtitle && <p className="text-xs text-white/70">{subtitle}</p>}
            </div>
          </div>
          {email && (
            <div className={`mt-3 flex items-center text-xs text-white/70 ${beside ? "gap-2" : "gap-3"}`}>
              <p className="min-w-0 flex-1 truncate">Signed in as {email}</p>
              {beside}
              {onSignOut && (
                <button type="button" onClick={onSignOut} className="shrink-0 rounded-full bg-white/10 px-3 py-1 text-white">
                  Sign out
                </button>
              )}
            </div>
          )}
        </div>
      </header>
      {children}
    </div>
  );
}

/** The page's content column. Leaves room at the bottom for the tab bar. */
export function Content({ children }: { children: ReactNode }) {
  return <main className="mx-auto max-w-md px-5 pb-28 pt-5">{children}</main>;
}

export type Tab = { name: string; content: ReactNode };

/**
 * Screens behind a bottom tab bar, opening on the first. Every screen stays mounted and the others
 * are hidden, so switching back keeps its place (and doesn't load it again).
 * The open tab is kept here, unless current and onSelect are given to keep it outside (so one
 * screen can open another).
 */
export function Tabs({
  tabs,
  current: given,
  onSelect,
}: {
  tabs: Tab[];
  current?: string;
  onSelect?: (name: string) => void;
}) {
  const [own, setOwn] = useState(tabs[0].name);
  const current = onSelect ? (given ?? tabs[0].name) : own;
  const setCurrent = onSelect ?? setOwn;
  return (
    <>
      {tabs.map((tab) => (
        <div key={tab.name} hidden={tab.name !== current}>
          {tab.content}
        </div>
      ))}
      <nav aria-label="Screens" className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto grid max-w-md" style={{ gridTemplateColumns: `repeat(${tabs.length}, 1fr)` }}>
          {tabs.map(({ name }) => {
            const active = name === current;
            return (
              <button
                key={name}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => setCurrent(name)}
                className={`flex flex-col items-center gap-1 py-3 text-xs font-semibold ${active ? "text-accent-text" : "text-muted"}`}
              >
                <span aria-hidden="true" className={`h-1 w-6 rounded-full ${active ? "bg-accent" : "bg-transparent"}`} />
                {name}
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}
