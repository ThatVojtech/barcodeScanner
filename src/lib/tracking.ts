/**
 * Where an order / parcel is – one simple scale for GLS and Zásilkovna, so a phone call
 * "Dobrý den, kde mám objednávku?" can be answered at a glance.
 */
export type Stage =
	| 'waiting' // in the WMS, not picked yet
	| 'picking'
	| 'packed' // picked, no label yet (or a label made outside the WMS we don't know)
	| 'label' // label printed, the carrier hasn't taken it yet
	| 'handed' // the carrier took it from us
	| 'transit'
	| 'depot'
	| 'out' // the driver is delivering it today
	| 'pickup' // waiting at the pick-up point / box
	| 'delivered'
	| 'problem'
	| 'returned'
	| 'cancelled';

export const STAGES: Record<Stage, { icon: string; label: string; tone: string; step: number }> = {
	waiting: { icon: '🕐', label: 'Čeká na vychystání', tone: 'bg-gray-700 text-gray-100', step: 0 },
	picking: { icon: '🧺', label: 'Vychystává se', tone: 'bg-blue-800 text-blue-100', step: 0 },
	packed: { icon: '📦', label: 'Zabaleno', tone: 'bg-indigo-800 text-indigo-100', step: 1 },
	label: { icon: '🏷', label: 'Štítek hotový – čeká na řidiče', tone: 'bg-indigo-700 text-white', step: 1 },
	handed: { icon: '🚚', label: 'Převzal dopravce', tone: 'bg-sky-700 text-white', step: 2 },
	transit: { icon: '🛣', label: 'Na cestě', tone: 'bg-sky-700 text-white', step: 2 },
	depot: { icon: '🏢', label: 'V depu', tone: 'bg-cyan-700 text-white', step: 3 },
	out: { icon: '🛵', label: 'Dnes doručuje řidič', tone: 'bg-teal-600 text-white', step: 4 },
	pickup: { icon: '📍', label: 'Připraveno k vyzvednutí', tone: 'bg-amber-500 text-black', step: 4 },
	delivered: { icon: '✅', label: 'Doručeno', tone: 'bg-emerald-700 text-white', step: 5 },
	problem: { icon: '⚠️', label: 'Problém s doručením', tone: 'bg-red-700 text-white', step: 3 },
	returned: { icon: '↩️', label: 'Vrací se / vráceno', tone: 'bg-red-800 text-white', step: 3 },
	cancelled: { icon: '✖', label: 'Zrušeno', tone: 'bg-gray-800 text-gray-400', step: 0 }
};

/** the steps drawn as a row of icons */
export const STEPS = [
	{ icon: '🧺', label: 'Vychystání' },
	{ icon: '📦', label: 'Zabaleno' },
	{ icon: '🚚', label: 'Na cestě' },
	{ icon: '🏢', label: 'Depo' },
	{ icon: '📍', label: 'Doručování' },
	{ icon: '✅', label: 'Doručeno' }
];

/** finished – no more status checks */
export const FINAL: Stage[] = ['delivered', 'cancelled', 'returned'];

/** GLS status codes (MyGLS) → stage */
export function glsStage(code: string): Stage | null {
	const c = Number(code);
	if ([51, 52, 83, 84, 85].includes(c)) return 'label';
	if ([1, 86].includes(c)) return 'handed';
	if ([2, 21, 22, 25, 26, 27, 41, 53, 80].includes(c)) return 'transit';
	if ([3, 6, 7, 8, 9].includes(c)) return 'depot';
	if ([4, 32].includes(c)) return 'out';
	if ([54, 55, 56, 97].includes(c)) return 'pickup';
	if ([5, 58, 92].includes(c)) return 'delivered';
	if ([23, 40].includes(c)) return 'returned';
	if ([11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 24, 28, 29, 33, 34, 35, 42, 57].includes(c)) return 'problem';
	return null;
}

/** Zásilkovna status codes → stage */
export function packetaStage(code: string): Stage | null {
	return (
		(
			{
				1: 'label',
				12: 'handed',
				2: 'depot',
				3: 'depot',
				4: 'transit',
				6: 'transit',
				14: 'transit',
				5: 'pickup',
				7: 'delivered',
				9: 'returned',
				10: 'returned',
				15: 'returned',
				11: 'cancelled',
				16: 'problem',
				17: 'problem'
			} as Record<number, Stage>
		)[Number(code)] ?? null
	);
}

/** stage from the newest event that says something (a "Kontrola" scan keeps the stage before it) */
export function stageOf(carrier: string, events: { code: string }[]): Stage {
	const f = carrier === 'GLS' ? glsStage : packetaStage;
	for (const e of events) {
		const s = f(e.code);
		if (s) return s;
	}
	return 'label';
}

/** the public tracking page of the carrier */
export const trackingUrl = (carrier: string, number: string) =>
	carrier === 'GLS'
		? `https://gls-group.com/CZ/cs/sledovani-zasilek?match=${encodeURIComponent(number)}`
		: `https://tracking.packeta.com/cs/?id=${encodeURIComponent(number.replace(/\s/g, ''))}`;

/** "Z 123 4567 890" / GLS 10–11 digits – looks like a parcel number? */
export function parcelGuess(raw: string): { carrier: 'GLS' | 'PACKETA' | null; number: string } | null {
	const s = raw.replace(/[\s-]/g, '');
	if (/^Z\d{10}$/i.test(s)) return { carrier: 'PACKETA', number: s.toUpperCase() };
	if (/^\d{10,11}$/.test(s)) return { carrier: null, number: s };
	return null;
}

export type DeliveryParcel = {
	id: number;
	carrier: string;
	number: string;
	stage: Stage;
	statusText: string | null;
	statusAt: string | null;
	storedUntil: string | null;
	cod: number;
	error: string | null;
	checkedAt: string | null;
	history?: { at: string; code: string; text: string; place: string }[];
};
export type Delivery = {
	key: string;
	orderId: number | null;
	orderNumber: string;
	name: string;
	city: string;
	orderStatus: string | null;
	carrier: string;
	carrierKind: string;
	date: string;
	stage: Stage;
	note: string;
	parcels: DeliveryParcel[];
};
