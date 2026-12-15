import { describe, expect, it, vi } from 'vitest';
import { AppError } from '../appError.ts';
import { batchedReader, isRead, type RunBatch } from './clientBatch.ts';

const echo: RunBatch = async (_socket, commands) => commands.map((c) => ({ ok: true, text: c.join(' ') }));

describe('questions to fail2ban sent together', () => {
  it('sends what is asked at once in one process, the same question once', async () => {
    const single = vi.fn(async () => 'single');
    const batch = vi.fn(echo);
    const read = batchedReader('/run/x.sock', single, batch);
    const jails = Array.from({ length: 20 }, (_, i) => `j${i}`);
    const answers = await Promise.all([...jails, 'j0'].map((j) => read(['status', j])));
    expect(answers.at(-1)).toBe('status j0');
    expect(answers[19]).toBe('status j19');
    expect(batch).toHaveBeenCalledTimes(1);
    expect(batch.mock.calls[0]?.[1]).toHaveLength(20);
    expect(single).not.toHaveBeenCalled();
  });

  it('groups what comes in while a read runs, and asks a lone question the usual way', async () => {
    let release = (_: string) => {};
    const single = vi.fn(() => new Promise<string>((resolve) => (release = resolve)));
    const batch = vi.fn(echo);
    const read = batchedReader('/run/x.sock', single, batch);
    const first = read(['status']);
    await vi.waitFor(() => expect(single).toHaveBeenCalledTimes(1));
    const later = [read(['status', 'a']), read(['status', 'b'])];
    release('jails');
    expect(await first).toBe('jails');
    expect(await Promise.all(later)).toEqual(['status a', 'status b']);
    expect(batch).toHaveBeenCalledTimes(1);
  });

  it('keeps a refused question apart from the others', async () => {
    const batch: RunBatch = async (_s, commands) =>
      commands.map(([, jail]) =>
        jail === 'gone' ? { ok: false, text: "Sorry but the jail 'gone' does not exist" } : { ok: true, text: 'fine' },
      );
    const read = batchedReader('/run/x.sock', async () => 'single', batch);
    const [good, gone] = await Promise.allSettled([read(['status', 'sshd']), read(['status', 'gone'])]);
    expect(good).toMatchObject({ value: 'fine' });
    expect(gone).toMatchObject({ reason: { code: 'NOT_FOUND' } });
  });

  it('asks one by one for a while where python3 does not know fail2ban', async () => {
    const single = vi.fn(async (args: string[]) => args.join(' '));
    const batch = vi.fn<RunBatch>(async () => null);
    const read = batchedReader('/run/x.sock', single, batch);
    const both = () => Promise.all([read(['status', 'a']), read(['status', 'b'])]);
    expect(await both()).toEqual(['status a', 'status b']);
    expect(await both()).toEqual(['status a', 'status b']);
    expect(batch).toHaveBeenCalledTimes(1);
    expect(single).toHaveBeenCalledTimes(4);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 11 * 60_000 });
    await both().finally(() => vi.useRealTimers());
    expect(batch).toHaveBeenCalledTimes(2);
  });

  it('fails the questions of a batch that got no answer, then works again', async () => {
    const batch = vi.fn(echo).mockRejectedValueOnce(new AppError('UNAVAILABLE', 'fail2ban did not answer'));
    const read = batchedReader('/run/x.sock', async () => 'single', batch);
    const both = () => Promise.allSettled([read(['status', 'a']), read(['status', 'b'])]);
    expect((await both()).map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect((await both()).map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
  });

  it('never shares a change', () => {
    expect(isRead(['set', 'sshd', 'banip', '203.0.113.7'])).toBe(false);
    expect(isRead(['reload'])).toBe(false);
    expect(isRead(['get', 'sshd', 'bantime'])).toBe(true);
  });
});
