// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import LoginForm from '@/components/react/admin/LoginForm';
import { navigate } from '@/components/react/admin/navigation';
import { getAdminLabels } from '@/i18n/utils';

import {
  click,
  deferred,
  flush,
  getButton,
  getByLabel,
  jsonResponse,
  queryAlert,
  render,
  typeInto,
  type Rendered,
} from './dom';

vi.mock('@/components/react/admin/navigation', () => ({ navigate: vi.fn() }));

const labels = getAdminLabels('he');
const fetchMock = vi.fn<typeof fetch>();
let view: Rendered;

function fillAndSubmit() {
  typeInto(getByLabel(view.container, labels['admin.signIn.email']), 'admin@example.test');
  typeInto(getByLabel(view.container, labels['admin.signIn.password']), 'a-long-password');
  click(getButton(view.container, labels['admin.signIn.submit']));
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  view = render(<LoginForm labels={labels} />);
});

afterEach(() => {
  view.unmount();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('LoginForm', () => {
  it('renders labelled email and password fields with the right autocomplete hints', () => {
    const email = getByLabel(view.container, labels['admin.signIn.email']);
    const password = getByLabel(view.container, labels['admin.signIn.password']);
    expect(email.type).toBe('email');
    expect(email.autocomplete).toBe('username');
    expect(email.getAttribute('dir')).toBe('ltr');
    expect(email.required).toBe(true);
    expect(password.type).toBe('password');
    expect(password.autocomplete).toBe('current-password');
  });

  it('posts the credentials as JSON and goes where the server says', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { next: '/admin/2fa' }));
    fillAndSubmit();
    await flush();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/auth/sign-in/email');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({
      email: 'admin@example.test',
      password: 'a-long-password',
    });
    expect(navigate).toHaveBeenCalledWith('/admin/2fa');
  });

  it('shows a loading state and ignores repeated submissions', async () => {
    const response = deferred<Response>();
    fetchMock.mockReturnValue(response.promise);
    fillAndSubmit();

    const button = getButton(view.container, labels['admin.signIn.submitting']);
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
    click(button);
    view.container.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true }));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    response.resolve(jsonResponse(200, { next: '/admin/2fa/setup' }));
    await flush();
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it.each([
    [401, { error: 'invalid_credentials' }, 'admin.error.invalidCredentials'],
    [429, { error: 'rate_limited' }, 'admin.error.rateLimited'],
    [503, { error: 'unavailable' }, 'admin.error.unavailable'],
    [500, 'not json', 'admin.error.generic'],
  ] as const)('shows a translated error for HTTP %i', async (status, body, key) => {
    fetchMock.mockResolvedValue(
      typeof body === 'string' ? new Response(body, { status }) : jsonResponse(status, body),
    );
    fillAndSubmit();
    await flush();

    expect(queryAlert(view.container)?.textContent).toContain(labels[key]);
    expect(getButton(view.container, labels['admin.signIn.submit']).disabled).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('reports network failures and lets the user retry', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    fillAndSubmit();
    await flush();
    expect(queryAlert(view.container)?.textContent).toContain(labels['admin.error.network']);

    fetchMock.mockResolvedValueOnce(jsonResponse(200, { next: '/admin/2fa' }));
    click(getButton(view.container, labels['admin.signIn.submit']));
    await flush();
    expect(navigate).toHaveBeenCalledWith('/admin/2fa');
  });

  it('never follows an unexpected redirect target from the response', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { next: 'https://evil.example' }));
    fillAndSubmit();
    await flush();
    expect(navigate).not.toHaveBeenCalled();
    expect(queryAlert(view.container)?.textContent).toContain(labels['admin.error.generic']);
  });
});
