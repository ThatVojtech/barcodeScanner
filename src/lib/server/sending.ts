/**
 * Documents being sent to Pohoda right now (in this server process).
 * Taking one back out of the queue meanwhile could create it in Pohoda twice, so that is refused.
 */
type Kind = "order" | "prijemka" | "pos" | "ship";
const sets: Record<Kind, Set<number>> = {
  order: new Set(),
  prijemka: new Set(),
  pos: new Set(),
  ship: new Set(),
};

export const isOrderSending = (id: number) => sets.order.has(id);
export const isPrijemkaSending = (id: number) => sets.prijemka.has(id);
export const isSending = (kind: Kind, id: number) => sets[kind].has(id);

/** runs fn unless the same document is being sent right now (then throws `busyMessage`) */
export async function onlyOnce<T>(
  kind: Kind,
  id: number,
  busyMessage: string,
  fn: () => Promise<T>,
): Promise<T> {
  if (sets[kind].has(id)) throw new Error(busyMessage);
  return whileSending(kind, id, fn);
}

export async function whileSending<T>(
  kind: Kind,
  id: number,
  fn: () => Promise<T>,
): Promise<T> {
  const set = sets[kind];
  set.add(id);
  try {
    return await fn();
  } finally {
    set.delete(id);
  }
}
