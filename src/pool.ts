/**
 * A small worker pool, shared by everything that asks a service about many
 * things at once.
 */

/**
 * Runs `work` over every item with at most `limit` going at once, keeping the
 * results in the items' order. For lookups against services that are happy
 * with a few requests in flight but not a hundred.
 */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const i = next;
      next += 1;
      if (i >= items.length) return;
      out[i] = await work(items[i]!, i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
