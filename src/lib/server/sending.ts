/**
 * Documents being sent to Pohoda right now (in this server process).
 * Taking one back out of the queue meanwhile could create it in Pohoda twice, so that is refused.
 */
const orders = new Set<number>();
const prijemky = new Set<number>();

export const isOrderSending = (id: number) => orders.has(id);
export const isPrijemkaSending = (id: number) => prijemky.has(id);

export async function whileSending<T>(kind: 'order' | 'prijemka', id: number, fn: () => Promise<T>): Promise<T> {
	const set = kind === 'order' ? orders : prijemky;
	set.add(id);
	try {
		return await fn();
	} finally {
		set.delete(id);
	}
}
