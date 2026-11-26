// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { navigate } from '@/components/react/admin/navigation';
import TwoFactorEnrollment, { manualKey } from '@/components/react/admin/TwoFactorEnrollment';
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
const enrollment = {
  totpURI:
    'otpauth://totp/Orpa%20Dolev:a%40example.test?secret=JBSWY3DPEHPK3PXPJBSWY3DPEH&issuer=Orpa+Dolev',
  backupCodes: Array.from({ length: 10 }, (_, index) => `CODE${index}-ABCDE`),
};
let view: Rendered;

function startEnrollment() {
  fetchMock.mockResolvedValueOnce(jsonResponse(200, enrollment));
  typeInto(getByLabel(view.container, labels['admin.signIn.password']), 'a-long-password');
  click(getButton(view.container, labels['admin.setup.start']));
  return flush();
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  localStorage.clear();
  sessionStorage.clear();
  view = render(<TwoFactorEnrollment labels={labels} />);
});

afterEach(() => {
  view.unmount();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('TwoFactorEnrollment', () => {
  it('starts by confirming the password', async () => {
    expect(view.container.textContent).toContain(labels['admin.setup.step1']);
    await startEnrollment();
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/auth/two-factor/enable');
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      password: 'a-long-password',
    });
  });

  it('shows a wrong password without leaving step 1', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(400, { error: 'invalid_password' }));
    typeInto(getByLabel(view.container, labels['admin.signIn.password']), 'wrong-password');
    click(getButton(view.container, labels['admin.setup.start']));
    await flush();
    expect(queryAlert(view.container)?.textContent).toContain(
      labels['admin.error.invalidPassword'],
    );
    expect(view.container.textContent).toContain(labels['admin.setup.step1']);
  });

  it('shows the QR code, the manual key, and the recovery codes before verification', async () => {
    await startEnrollment();
    const qr = view.container.querySelector('svg[role="img"]');
    expect(qr?.getAttribute('aria-label')).toBe(labels['admin.setup.qrLabel']);
    expect(qr?.querySelector('path')?.getAttribute('d')).toMatch(/^M\d+ \d+h1v1h-1z/);
    expect(view.container.textContent).toContain('JBSW Y3DP EHPK 3PXP JBSW Y3DP EH');
    const codes = [...view.container.querySelectorAll('ol li')].map((item) => item.textContent);
    expect(codes).toEqual(enrollment.backupCodes);
    expect(view.container.textContent).toContain(labels['admin.setup.recoveryIntro']);
    // No verification step yet.
    expect(view.container.textContent).not.toContain(labels['admin.setup.step3']);
  });

  it('requires confirming that the recovery codes were saved before continuing', async () => {
    await startEnrollment();
    const next = getButton(view.container, labels['admin.setup.toVerify']);
    expect(next.disabled).toBe(true);
    click(next);
    expect(view.container.textContent).not.toContain(labels['admin.setup.step3']);

    click(getByLabel(view.container, labels['admin.setup.saved']));
    expect(getButton(view.container, labels['admin.setup.toVerify']).disabled).toBe(false);
    click(getButton(view.container, labels['admin.setup.toVerify']));
    expect(view.container.textContent).toContain(labels['admin.setup.step3']);
  });

  it('completes enrollment with a code from the app', async () => {
    await startEnrollment();
    click(getByLabel(view.container, labels['admin.setup.saved']));
    click(getButton(view.container, labels['admin.setup.toVerify']));

    fetchMock.mockResolvedValueOnce(jsonResponse(200, { next: '/admin' }));
    typeInto(getByLabel(view.container, labels['admin.challenge.code']), '123456');
    click(getButton(view.container, labels['admin.setup.verify']));
    await flush();

    expect(fetchMock.mock.calls[1]?.[0]).toBe('/api/auth/two-factor/verify-totp');
    expect(navigate).toHaveBeenCalledWith('/admin');
  });

  it('keeps the codes reachable after a wrong code and on going back', async () => {
    await startEnrollment();
    click(getByLabel(view.container, labels['admin.setup.saved']));
    click(getButton(view.container, labels['admin.setup.toVerify']));
    fetchMock.mockResolvedValueOnce(jsonResponse(401, { error: 'invalid_code' }));
    typeInto(getByLabel(view.container, labels['admin.challenge.code']), '000000');
    click(getButton(view.container, labels['admin.setup.verify']));
    await flush();
    expect(queryAlert(view.container)?.textContent).toContain(labels['admin.error.invalidCode']);

    click(getButton(view.container, labels['admin.setup.back']));
    expect(view.container.querySelectorAll('ol li')).toHaveLength(10);
  });

  it('asks to sign in again when the password-only session expired mid-setup', async () => {
    await startEnrollment();
    click(getByLabel(view.container, labels['admin.setup.saved']));
    click(getButton(view.container, labels['admin.setup.toVerify']));
    fetchMock.mockResolvedValueOnce(jsonResponse(401, { error: 'session_expired' }));
    typeInto(getByLabel(view.container, labels['admin.challenge.code']), '123456');
    click(getButton(view.container, labels['admin.setup.verify']));
    await flush();

    const alert = queryAlert(view.container);
    expect(alert?.textContent).toContain(labels['admin.error.sessionExpired']);
    expect(alert?.querySelector('a')?.getAttribute('href')).toBe('/admin/login');
  });

  it('restarts at step 1 after an interruption and never stores secrets in the browser', async () => {
    await startEnrollment();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(document.cookie).toBe('');

    // A reload or a new visit mounts the island again: nothing survives.
    view.unmount();
    view = render(<TwoFactorEnrollment labels={labels} />);
    expect(view.container.textContent).toContain(labels['admin.setup.step1']);
    expect(view.container.textContent).not.toContain(enrollment.backupCodes[0]);
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('copies the recovery codes and reports the result', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await startEnrollment();
    click(getButton(view.container, labels['admin.setup.copy']));
    await flush();
    expect(writeText).toHaveBeenCalledWith(enrollment.backupCodes.join('\n'));
    expect(view.container.textContent).toContain(labels['admin.setup.copied']);
  });

  it('formats the manual key in groups of four', () => {
    expect(manualKey('otpauth://totp/x?secret=ABCDEFGHIJ')).toBe('ABCD EFGH IJ');
  });
});
