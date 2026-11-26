// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { navigate } from '@/components/react/admin/navigation';
import TwoFactorChallenge from '@/components/react/admin/TwoFactorChallenge';
import { getAdminLabels } from '@/i18n/utils';

import {
  click,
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

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  view = render(<TwoFactorChallenge labels={labels} />);
});

afterEach(() => {
  view.unmount();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('TwoFactorChallenge', () => {
  it('asks for a 6-digit authenticator code first', () => {
    const code = getByLabel(view.container, labels['admin.challenge.code']);
    expect(code.inputMode).toBe('numeric');
    expect(code.autocomplete).toBe('one-time-code');
    expect(code.pattern).toBe('[0-9]{6}');
    expect(code.getAttribute('dir')).toBe('ltr');
    expect(view.container.textContent).toContain(labels['admin.challenge.intro']);
  });

  it('verifies the TOTP code and continues to /admin', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { next: '/admin' }));
    typeInto(getByLabel(view.container, labels['admin.challenge.code']), '123456');
    click(getButton(view.container, labels['admin.challenge.submit']));
    await flush();

    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/auth/two-factor/verify-totp');
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({ code: '123456' });
    expect(navigate).toHaveBeenCalledWith('/admin');
  });

  it('shows an invalid code and keeps the user on the page', async () => {
    fetchMock.mockResolvedValue(jsonResponse(401, { error: 'invalid_code' }));
    typeInto(getByLabel(view.container, labels['admin.challenge.code']), '000000');
    click(getButton(view.container, labels['admin.challenge.submit']));
    await flush();

    expect(queryAlert(view.container)?.textContent).toContain(labels['admin.error.invalidCode']);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('offers a sign-in link when the challenge has expired', async () => {
    fetchMock.mockResolvedValue(jsonResponse(401, { error: 'challenge_expired' }));
    typeInto(getByLabel(view.container, labels['admin.challenge.code']), '123456');
    click(getButton(view.container, labels['admin.challenge.submit']));
    await flush();

    const alert = queryAlert(view.container);
    expect(alert?.textContent).toContain(labels['admin.error.challengeExpired']);
    expect(alert?.querySelector('a')?.getAttribute('href')).toBe('/admin/login');
  });

  it('switches to recovery codes and verifies one', async () => {
    click(getButton(view.container, labels['admin.challenge.useRecoveryCode']));
    const code = getByLabel(view.container, labels['admin.challenge.recoveryCode']);
    expect(code.value).toBe('');
    expect(code.autocomplete).toBe('off');
    expect(view.container.textContent).toContain(labels['admin.challenge.recoveryIntro']);

    fetchMock.mockResolvedValue(jsonResponse(200, { next: '/admin' }));
    typeInto(code, 'ABCDE-12345');
    click(getButton(view.container, labels['admin.challenge.submit']));
    await flush();

    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/auth/two-factor/verify-backup-code');
    expect(navigate).toHaveBeenCalledWith('/admin');
  });

  it('shows the temporary lock clearly', async () => {
    fetchMock.mockResolvedValue(jsonResponse(429, { error: 'locked' }));
    typeInto(getByLabel(view.container, labels['admin.challenge.code']), '123456');
    click(getButton(view.container, labels['admin.challenge.submit']));
    await flush();
    expect(queryAlert(view.container)?.textContent).toContain(labels['admin.error.locked']);
  });
});
