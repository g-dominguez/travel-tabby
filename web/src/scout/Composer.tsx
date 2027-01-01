import { useState } from "react";
import { input, primaryButton, Problem } from "../ui";

/**
 * A message box for Scout. Sending is off while a send is under way, so a double tap can't send twice.
 * "disabled" turns the whole box off (the demo's New Brief).
 */
export function Composer(props: {
  label: string;
  placeholder: string;
  button: string;
  send: (text: string) => Promise<void>;
  disabled?: boolean;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const submit = async () => {
    if (!text.trim() || busy || props.disabled) return;
    setBusy(true);
    setError(undefined);
    try {
      await props.send(text.trim());
      setText("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="mt-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <label className="sr-only" htmlFor={`composer-${props.button}`}>
        {props.label}
      </label>
      <textarea
        id={`composer-${props.button}`}
        value={text}
        placeholder={props.placeholder}
        rows={3}
        maxLength={4000}
        disabled={props.disabled}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void submit();
        }}
        className={input}
      />
      <button type="submit" disabled={busy || !text.trim() || props.disabled} className={`mt-2 w-full ${primaryButton}`}>
        {busy ? "Sending…" : props.button}
      </button>
      {error && <Problem>{error}</Problem>}
    </form>
  );
}
