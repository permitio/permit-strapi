// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferred, httpError } from '#admin/testing/deferred';
import type { Outcome } from '#admin/api/messages';
import { useAction } from '#admin/hooks/useAction';
import { useEditable } from '#admin/hooks/useEditable';
import { useLoad } from '#admin/hooks/useLoad';

afterEach(cleanup);

describe('useLoad', () => {
  it('ignores an older answer that arrives after a newer one', async () => {
    const [first, second] = [deferred<string>(), deferred<string>()];
    const load = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result } = renderHook(() => useLoad({ load, failure: 'Failed.' }));
    act(() => void result.current.reload());

    await act(async () => second.resolve('new'));
    await act(async () => first.resolve('old'));

    expect(result.current.state).toEqual({ status: 'ready', data: 'new' });
  });

  it('shows a failure and can try again', async () => {
    const load = vi.fn().mockRejectedValueOnce(httpError(500)).mockResolvedValueOnce('value');
    const { result } = renderHook(() => useLoad({ load, failure: 'Failed.' }));
    await waitFor(() =>
      expect(result.current.state).toEqual({
        status: 'error',
        message: 'Failed. Check the Strapi log for the reason.',
      }),
    );
    await act(() => result.current.reload());
    expect(result.current.state).toEqual({ status: 'ready', data: 'value' });
  });

  it('waits until it is needed, then loads once', async () => {
    const load = vi.fn().mockResolvedValue('value');
    const { rerender } = renderHook(({ when }) => useLoad({ load, failure: 'Failed.', when }), {
      initialProps: { when: false },
    });
    expect(load).not.toHaveBeenCalled();
    for (const when of [true, false, true]) await act(async () => rerender({ when }));
    expect(load).toHaveBeenCalledOnce();
  });
});

describe('useAction', () => {
  it('sends one request for a double click', async () => {
    const { promise, resolve } = deferred<Outcome>();
    const perform = vi.fn(() => promise);
    const { result } = renderHook(() => useAction(perform, 'Failed.'));

    let runs: Promise<boolean>[] = [];
    act(() => {
      runs = [result.current.run(), result.current.run()];
    });
    expect(result.current.isPending).toBe(true);
    await act(async () => resolve({ kind: 'success', message: 'Done.' }));

    expect(perform).toHaveBeenCalledOnce();
    await expect(Promise.all(runs)).resolves.toEqual([true, false]);
    expect(result.current).toMatchObject({
      isPending: false,
      outcome: { kind: 'success', message: 'Done.' },
    });
  });

  it('reports a failure and can run again', async () => {
    const perform = vi.fn().mockRejectedValueOnce(httpError(400, 'Wrong key.'));
    perform.mockResolvedValueOnce(null);
    const { result } = renderHook(() => useAction(perform, 'Failed.'));
    await act(() => result.current.run());
    expect(result.current.outcome).toEqual({ kind: 'danger', message: 'Failed. Wrong key.' });
    await act(() => result.current.run());
    expect(result.current.outcome).toBeNull();
  });
});

/** `server` holds the stored value. The test can change it like another admin would. */
function setupEditable(store = async (value: string) => value) {
  const server = { value: 'saved' };
  const save = vi.fn(async (value: string) => {
    server.value = await store(value);
    return server.value;
  });
  const view = renderHook(() =>
    useEditable({
      load: async () => server.value,
      save,
      fingerprint: (value) => value.trim(),
      loadFailure: 'Not loaded.',
      saveFailure: 'Not saved.',
      saved: 'Saved.',
    }),
  );
  const ready = () => {
    const { current } = view.result;
    if (current.status !== 'ready') throw new Error(`Still ${current.status}`);
    return current;
  };
  return { server, save, ready, loaded: waitFor(() => ready()) };
}

describe('useEditable', () => {
  it('is dirty only while the edit makes a difference', async () => {
    const { ready, loaded } = setupEditable();
    await loaded;
    act(() => ready().edit(() => 'other'));
    expect(ready().isDirty).toBe(true);
    act(() => ready().edit(() => 'saved '));
    expect(ready().isDirty).toBe(false);
  });

  it('shows what was stored after a save', async () => {
    const { ready, loaded } = setupEditable(async (value) => value.trim());
    await loaded;
    act(() => ready().edit(() => ' next '));
    await act(() => ready().save());
    expect(ready()).toMatchObject({
      value: 'next',
      savedValue: 'next',
      isDirty: false,
      outcome: { kind: 'success', message: 'Saved.' },
    });
  });

  it('keeps edits made while a save is running', async () => {
    const { promise, resolve } = deferred<string>();
    const { ready, loaded } = setupEditable(() => promise);
    await loaded;
    act(() => ready().edit(() => 'first'));
    act(() => void ready().save());
    act(() => ready().edit((value) => `${value} and second`));
    await act(async () => resolve('first'));
    expect(ready()).toMatchObject({
      value: 'first and second',
      savedValue: 'first',
      isDirty: true,
      outcome: null,
    });
  });

  it('builds on the saved value when edits come in before the page shows it', async () => {
    const { ready, loaded } = setupEditable();
    await loaded;
    act(() => ready().edit(() => 'first'));
    const { edit, save } = ready();
    await act(async () => {
      await save();
      edit((value) => `${value}, second`);
      edit((value) => `${value}, third`);
    });
    expect(ready()).toMatchObject({ value: 'first, second, third', savedValue: 'first' });
  });

  it('does not overwrite a change that this page has not shown', async () => {
    const { server, save, ready, loaded } = setupEditable();
    await loaded;
    act(() => ready().edit(() => 'mine'));
    server.value = 'theirs';
    await act(() => ready().save());
    expect(save).not.toHaveBeenCalled();
    expect(ready()).toMatchObject({
      value: 'mine',
      isDirty: true,
      outcome: {
        kind: 'danger',
        message:
          'Not saved. They were changed elsewhere after this page loaded them. Reload the page and try again.',
      },
    });
  });

  it('can save again after the answer to a save got lost', async () => {
    const { server, save, ready, loaded } = setupEditable();
    await loaded;
    act(() => ready().edit(() => 'mine'));
    save.mockImplementationOnce(async (value) => {
      server.value = value;
      throw new TypeError('Failed to fetch');
    });
    await act(() => ready().save());
    expect(ready().outcome?.kind).toBe('danger');
    await act(() => ready().save());
    expect(ready()).toMatchObject({ savedValue: 'mine', isDirty: false });
  });

  it('keeps the edit when a save fails', async () => {
    const { ready, loaded } = setupEditable(() => Promise.reject(httpError(500)));
    await loaded;
    act(() => ready().edit(() => 'next'));
    await act(() => ready().save());
    expect(ready()).toMatchObject({
      value: 'next',
      savedValue: 'saved',
      isDirty: true,
      outcome: { kind: 'danger' },
    });
  });
});
