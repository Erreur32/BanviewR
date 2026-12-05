import { beforeEach, describe, expect, it } from 'vitest';
import { notify, useNotificationStore } from './notificationStore.ts';

beforeEach(() => useNotificationStore.setState({ toasts: [] }));
const toasts = () => useNotificationStore.getState().toasts;

describe('notifications', () => {
  it('counts a repeated message instead of stacking it, and keeps five at most', () => {
    notify('success', 'Saved.');
    notify('success', 'Saved.');
    expect(toasts()).toMatchObject([{ message: 'Saved.', repeat: 2 }]);
    for (let i = 0; i < 6; i++) notify('info', `n${i}`);
    expect(toasts().map((t) => t.message)).toEqual(['n1', 'n2', 'n3', 'n4', 'n5']);
  });

  it('leaves an error longer than a success, and takes a title', () => {
    notify('success', 'a');
    notify('error', 'b', { title: 'Agent offline' });
    const [ok, error] = toasts();
    expect(error?.duration).toBeGreaterThan(ok?.duration ?? 0);
    expect(error?.title).toBe('Agent offline');
  });
});
