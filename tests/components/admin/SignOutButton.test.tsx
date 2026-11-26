// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { navigate } from '@/components/react/admin/navigation';
import SignOutButton from '@/components/react/admin/SignOutButton';
import { getAdminLabels } from '@/i18n/utils';

import { click, deferred, flush, getButton, jsonResponse, render, type Rendered } from './dom';

vi.mock('@/components/react/admin/navigation', () => ({ navigate: vi.fn() }));

const labels = getAdminLabels('he');
const fetchMock = vi.fn<typeof fetch>();
let view: Rendered;

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  view = render(<SignOutButton labels={labels} />);
});

afterEach(() => {
  view.unmount();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('SignOutButton', () => {
  it('signs out once, even when clicked repeatedly, then goes to the sign-in page', async () => {
    const response = deferred<Response>();
    fetchMock.mockReturnValue(response.promise);
    click(getButton(view.container, labels['admin.signOut']));
    const busy = getButton(view.container, labels['admin.signingOut']);
    expect(busy.disabled).toBe(true);
    click(busy);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/auth/sign-out');

    response.resolve(jsonResponse(200, { next: '/admin/login' }));
    await flush();
    expect(navigate).toHaveBeenCalledWith('/admin/login');
  });

  it('reports a failure', async () => {
    fetchMock.mockRejectedValue(new TypeError('offline'));
    click(getButton(view.container, labels['admin.signOut']));
    await flush();
    expect(view.container.querySelector('[role="alert"]')?.textContent).toBe(
      labels['admin.error.network'],
    );
    expect(navigate).not.toHaveBeenCalled();
  });
});
