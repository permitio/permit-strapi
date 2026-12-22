import { expect, it, vi } from 'vitest';
import { requireRows, type Subject } from '#server/gate/checks';

it('does not take an empty list of rows for a permission', async () => {
  const bulkCheck = vi.fn();
  const subject = { permit: { bulkCheck } } as unknown as Subject;
  await expect(requireRows(subject, [])).rejects.toThrow('No rows to decide on');
  expect(bulkCheck).not.toHaveBeenCalled();
});
