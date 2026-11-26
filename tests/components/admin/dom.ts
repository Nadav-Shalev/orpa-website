import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';

// Minimal interaction helpers for island tests under `@vitest-environment happy-dom`
// (react-dom/client + act; no testing-library dependency).
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export interface Rendered {
  container: HTMLElement;
  unmount: () => void;
}

export function render(ui: ReactNode): Rendered {
  const container = document.createElement('div');
  // appendChild, not append: the workerd global types redeclare Element#append (HTMLRewriter).
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(ui));
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

/** The form control labelled by the visible text `text`. */
export function getByLabel<T extends HTMLElement = HTMLInputElement>(
  container: HTMLElement,
  text: string,
): T {
  const label = [...container.querySelectorAll('label')].find(
    (element) => element.textContent?.trim() === text,
  );
  if (!label?.htmlFor) throw new Error(`No label "${text}"`);
  const control = container.ownerDocument.getElementById(label.htmlFor);
  if (!control) throw new Error(`Label "${text}" points to nothing`);
  return control as T;
}

export function getButton(container: HTMLElement, text: string): HTMLButtonElement {
  const button = [...container.querySelectorAll('button')].find(
    (element) => element.textContent?.trim() === text,
  );
  if (!button) throw new Error(`No button "${text}"`);
  return button;
}

export function queryAlert(container: HTMLElement): HTMLElement | null {
  return container.querySelector('[role="alert"]');
}

/** Types into a controlled or uncontrolled input the way React expects. */
export function typeInto(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  act(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

export function click(element: HTMLElement): void {
  act(() => element.click());
}

/** Lets pending promises (fetch mocks) settle inside act. */
export async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** A promise that the test resolves later (to observe loading states). */
export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}
