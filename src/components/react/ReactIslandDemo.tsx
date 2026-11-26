import { useId, useState } from 'react';

interface Props {
  heading: string;
  buttonLabel: string;
  countLabel: string;
}

/**
 * ORPA-001 placeholder island: proves React renders on the server and hydrates in the browser.
 * Labels arrive as props so translations stay in src/i18n. Remove in ORPA-005.
 */
export default function ReactIslandDemo({ heading, buttonLabel, countLabel }: Props) {
  const headingId = useId();
  const [count, setCount] = useState(0);

  return (
    <section
      aria-labelledby={headingId}
      className="mt-8 rounded-lg border border-slate-200 p-6 text-start"
    >
      <h2 id={headingId} className="text-lg font-semibold">
        {heading}
      </h2>
      <div className="mt-4 flex flex-wrap items-center gap-4">
        <button
          type="button"
          onClick={() => setCount((value) => value + 1)}
          className="rounded-md bg-slate-900 px-4 py-2 text-white hover:bg-slate-700"
        >
          {buttonLabel}
        </button>
        <p aria-live="polite">
          {countLabel}: <output>{count}</output>
        </p>
      </div>
    </section>
  );
}
