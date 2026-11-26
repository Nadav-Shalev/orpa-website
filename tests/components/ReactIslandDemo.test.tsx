import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import ReactIslandDemo from '@/components/react/ReactIslandDemo';

describe('ReactIslandDemo', () => {
  it('server-renders the localized labels and an initial count of 0', () => {
    const html = renderToString(
      <ReactIslandDemo heading="כותרת" buttonLabel="לחצו כאן" countLabel="מספר לחיצות" />,
    );

    expect(html).toContain('כותרת');
    expect(html).toMatch(/<button[^>]*type="button"[^>]*>לחצו כאן<\/button>/);
    expect(html).toMatch(/<output>0<\/output>/);
  });

  it('labels its section with its heading', () => {
    const html = renderToString(<ReactIslandDemo heading="H" buttonLabel="B" countLabel="C" />);
    const id = /<h2 id="([^"]+)"/.exec(html)?.[1];

    expect(id).toBeDefined();
    expect(html).toContain(`aria-labelledby="${id}"`);
  });
});
