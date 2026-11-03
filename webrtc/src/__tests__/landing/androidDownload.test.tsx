import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import PublicNav from '../../components/Misc/PublicNav';
import { findWorkingCopy, probeCopy, shuffled, type ProbeResult } from '../../components/Misc/androidDownload';
import { ANDROID_APP_FILE_IDS, androidAppUrl, ANDROID_DRIVE_API_KEY } from '../../config/androidApp';

/**
 * On launch day Google paused downloads of the APK for the account that shared it, and a visitor
 * who tapped the button got Google's raw 403 page. The button now checks a copy before sending
 * the visitor to it, and says in plain words when every copy is paused.
 */
const response = (status: number) => ({ ok: status >= 200 && status < 300, status }) as Response;

describe('probeCopy', () => {
  it('reports a copy Google serves as ok', async () => {
    await expect(probeCopy('u', jest.fn().mockResolvedValue(response(200)))).resolves.toBe('ok');
  });

  it('reports a paused copy as blocked', async () => {
    await expect(probeCopy('u', jest.fn().mockResolvedValue(response(403)))).resolves.toBe('blocked');
  });

  it('reports a failed request as unreachable', async () => {
    await expect(probeCopy('u', jest.fn().mockRejectedValue(new TypeError('offline')))).resolves.toBe('unreachable');
  });

  it('gives up on a copy that does not answer in time', async () => {
    jest.useFakeTimers();
    const never = jest.fn((_url: string, init?: RequestInit) => new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    }));
    const result = probeCopy('u', never as unknown as typeof fetch, 4000);
    jest.advanceTimersByTime(4000);
    await expect(result).resolves.toBe('unreachable');
    jest.useRealTimers();
  });

  it('asks without a Referer, which makes Drive answer with its warning page', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response(200));
    await probeCopy('u', fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith('u', expect.objectContaining({ method: 'HEAD', referrerPolicy: 'no-referrer' }));
  });
});

describe('findWorkingCopy', () => {
  it('skips paused copies and returns the first one Google serves', async () => {
    const probe = jest.fn(async (url: string) => (url === 'b' ? 'ok' : 'blocked') as ProbeResult);
    await expect(findWorkingCopy(['a', 'b', 'c'], probe)).resolves.toEqual({ url: 'b' });
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it('says blocked when every copy is paused', async () => {
    await expect(findWorkingCopy(['a', 'b'], async () => 'blocked')).resolves.toEqual({ reason: 'blocked' });
  });

  it('says unreachable when no copy answered at all', async () => {
    await expect(findWorkingCopy(['a', 'b'], async () => 'unreachable')).resolves.toEqual({ reason: 'unreachable' });
  });

  it('says blocked when Google answered for some copies and the rest timed out', async () => {
    await expect(findWorkingCopy(['a', 'b'], async (u) => (u === 'a' ? 'blocked' : 'unreachable'))).resolves.toEqual({ reason: 'blocked' });
  });
});

describe('shuffled', () => {
  it('keeps every copy exactly once', () => {
    expect([...shuffled(['a', 'b', 'c', 'd'])].sort()).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('the Android download button', () => {
  const urls = ANDROID_APP_FILE_IDS.map((id) => androidAppUrl(id, ANDROID_DRIVE_API_KEY));
  let clicked: string[];

  beforeEach(() => {
    clicked = [];
    // The identity shuffle, so the copies are tried in the order they are listed.
    jest.spyOn(Math, 'random').mockReturnValue(0.9999);
    jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this.href);
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const renderNav = () => render(<MemoryRouter><PublicNav /></MemoryRouter>);

  it('has more than one copy to fall back on', () => {
    expect(ANDROID_APP_FILE_IDS.length).toBeGreaterThan(1);
    expect(new Set(ANDROID_APP_FILE_IDS).size).toBe(ANDROID_APP_FILE_IDS.length);
  });

  it('starts the download from the first copy Google still serves', async () => {
    global.fetch = jest.fn(async (url: string) => response(url === urls[0] ? 403 : 200)) as unknown as typeof fetch;
    renderNav();
    await userEvent.click(screen.getByRole('link', { name: 'Get the Android app' }));
    await waitFor(() => expect(clicked).toEqual([urls[1]]));
    expect(await screen.findByText(/your download has started/i)).toBeInTheDocument();
  });

  it('explains in plain words when every copy is paused, instead of showing Google’s error', async () => {
    global.fetch = jest.fn(async () => response(403)) as unknown as typeof fetch;
    renderNav();
    await userEvent.click(screen.getByRole('link', { name: 'Get the Android app' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent(/paused the download/i);
    expect(clicked).toEqual([]);
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('tells an offline visitor to check their connection', async () => {
    global.fetch = jest.fn(async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch;
    renderNav();
    await userEvent.click(screen.getByRole('link', { name: 'Get the Android app' }));
    expect(await screen.findByText(/check your internet connection/i)).toBeInTheDocument();
    expect(clicked).toEqual([]);
  });

  it('starts only one 2.7 GB download when the button is tapped twice', async () => {
    global.fetch = jest.fn(async () => response(200)) as unknown as typeof fetch;
    renderNav();
    const link = screen.getByRole('link', { name: 'Get the Android app' });
    await userEvent.click(link);
    await waitFor(() => expect(clicked).toHaveLength(1));
    await userEvent.click(link);
    expect(await screen.findByText(/already on its way/i)).toBeInTheDocument();
    expect(clicked).toHaveLength(1);
  });
});
