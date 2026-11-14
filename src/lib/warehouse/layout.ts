/**
 * Warehouse layout (metres) – shared by the map, the scanners and the QR label print.
 * x = along row A from the left wall, z = from the wall with row A towards the gate.
 * Dimensions are estimates (sklad-3d.html v3, 12. 11. 2026); the order and layout are what matters.
 *
 * Positions: one QR per rack and level.
 *  - pallet racks: SECTION-LEVEL (A3-2), level 1 = floor (D1: the low beam)
 *  - small racks: RACK-SHELF (S1A1-3, S1C-2, K1-3, E2-1), shelf 1 = bottom
 *  - floor zones (no QR, picked on the map): Z1…Z5
 */

export type LevelKind = 'pallet' | 'boxes' | 'shelf' | 'floor';

export type Level = {
	code: string;
	n: number;
	/** height of the surface goods stand on */
	y: number;
	/** free height above it */
	h: number;
	kind: LevelKind;
};

export type Rack = {
	id: string;
	type: 'pallet' | 'shelf' | 'zone';
	/** human title */
	title: string;
	group: string;
	/** corner of the footprint */
	x: number;
	z: number;
	/** 'x' = length runs along x, 'z' = along z */
	axis: 'x' | 'z';
	length: number;
	depth: number;
	/** which long side faces the aisle: 'near' = local depth 0, 'far' = local depth = depth (see toWorld) */
	front: 'near' | 'far';
	/** total height of the uprights */
	height: number;
	color: number;
	levels: Level[];
	/** pallet racks: beam heights */
	beams?: number[];
	deck?: boolean;
	/** top level is a storage area without QR (A5–A7) */
	topStore?: boolean;
	note?: string;
};

export const HALL = { w: 23, d: 11.6, h: 4.6, gate: { x0: 16.2, x1: 19.6 } };

export const RACK_COLORS = { black: 0x2b2f36, grey: 0x9aa1a9, white: 0xe9e9e6, blue: 0x2a5ba8 };

const UPRIGHT = 4.2;
const racks: Rack[] = [];

// ---------- pallet racks
function palletRack(id: string, x: number, z: number, axis: 'x' | 'z', depth: number, front: 'near' | 'far', beams: number[], opts: { deck?: boolean; topStore?: boolean; low?: boolean; boxesOn2?: boolean } = {}) {
	const bases = opts.low ? beams.map((b) => b + 0.06) : [0, ...beams.map((b) => b + 0.06)];
	const levels: Level[] = [];
	bases.forEach((y, i) => {
		const n = i + 1;
		const top = i === bases.length - 1;
		if (top && opts.topStore) return; // storage area, no position
		const next = top ? y + 1.5 : bases[i + 1] - 0.15;
		levels.push({ code: `${id}-${n}`, n, y, h: Math.max(0.4, next - y), kind: opts.boxesOn2 && n === 2 ? 'boxes' : 'pallet' });
	});
	racks.push({
		id,
		type: 'pallet',
		title: `Paletový regál ${id}`,
		group: id[0],
		x,
		z,
		axis,
		length: 2.7,
		depth,
		front,
		height: UPRIGHT,
		color: RACK_COLORS.blue,
		levels,
		beams,
		deck: opts.deck,
		topStore: opts.topStore
	});
}
for (let i = 0; i < 7; i++) {
	const id = `A${i + 1}`;
	palletRack(id, i * 2.7, 0, 'x', 1.1, 'far', i < 3 ? [2.4] : [2.4, 3.85], { deck: i === 0, topStore: i >= 4, boxesOn2: i >= 3 });
}
['B1', 'B2'].forEach((id, i) => palletRack(id, 0, 2.6 + i * 2.7, 'z', 1.1, 'near', [2.3]));
['C1', 'C2'].forEach((id, i) => palletRack(id, 3.6, 5.6 + i * 2.7, 'z', 1.0, 'far', [2.3]));
palletRack('D1', 4.6, 5.6, 'z', 1.0, 'near', [0.15, 2.75], { low: true });
palletRack('D2', 4.6, 8.3, 'z', 1.0, 'near', [2.3]);

// ---------- small racks: one rack per physical unit, one position per shelf
function shelfLevels(id: string, n: number, H: number): Level[] {
	const step = (H - 0.12) / (n - 1);
	return Array.from({ length: n }, (_, k) => ({
		code: `${id}-${k + 1}`,
		n: k + 1,
		y: 0.1 + k * step,
		h: k < n - 1 ? step - 0.05 : 0.45,
		kind: 'shelf' as const
	}));
}
function shelfRack(id: string, title: string, group: string, x: number, z: number, axis: 'x' | 'z', length: number, front: 'near' | 'far', n: number, color: number, H?: number, note?: string) {
	const height = H ?? (n >= 5 ? 2.0 : 1.8);
	racks.push({ id, type: 'shelf', title, group, x, z, axis, length, depth: 0.5, front, height, color, levels: shelfLevels(id, n, height), note });
}
const FACES: Record<string, string> = {
	S1A: 'k regálům D',
	S1B: 'k S2A',
	S2A: 'k S1B',
	S2B: 'k S3A',
	S3A: 'k S2B',
	S3B: 'k S4A',
	S4A: 'k S3B',
	S4B: 'k bráně'
};
/** Block = side A (faces left) + side B (faces right), back to back, + optional closing rack C. Rack 1 = at the C end (hall centre). */
function block(id: string, x: number, units: number[], n: number, colA: number, colB: number, capColor?: number) {
	const len = units.reduce((a, b) => a + b, 0);
	const z0 = 11.0 - len;
	(
		[
			['A', x, colA, 'far'],
			['B', x + 0.5, colB, 'near']
		] as const
	).forEach(([side, sx, col, front]) => {
		let z = z0;
		units.forEach((L, i) => {
			const rid = `${id}${side}${i + 1}`;
			shelfRack(rid, `Regál ${rid}`, id, sx, z, 'z', L, front, n, col, undefined, `Blok ${id}, strana ${side} (čelem ${FACES[id + side]}), ${i + 1}. regál od čela`);
			z += L;
		});
	});
	if (capColor !== undefined) shelfRack(`${id}C`, `Regál ${id}C`, id, x, z0 - 0.5, 'x', 1.0, 'near', n, capColor, undefined, `Čelo bloku ${id} (do středu haly)`);
}
block('S1', 8.2, [1.8, 1.8], 4, RACK_COLORS.black, RACK_COLORS.black, RACK_COLORS.black);
block('S2', 10.4, [1.8, 1.8], 4, RACK_COLORS.black, RACK_COLORS.black, RACK_COLORS.black);
block('S3', 12.6, [0.9, 0.9, 0.9, 0.9, 0.9, 0.9], 5, RACK_COLORS.black, RACK_COLORS.black);
block('S4', 14.8, [1.2, 1.2, 1.2, 1.2], 5, RACK_COLORS.grey, RACK_COLORS.white, RACK_COLORS.white);
shelfRack('K1', 'Spojovací regál K1', 'K', 9.2, 10.5, 'x', 1.2, 'near', 5, RACK_COLORS.black, undefined, 'Konec uličky mezi S1 a S2, u stěny s okny');
shelfRack('K2', 'Spojovací regál K2', 'K', 11.4, 10.5, 'x', 1.2, 'near', 5, RACK_COLORS.grey, undefined, 'Konec uličky mezi S2 a S3, u stěny s okny');
shelfRack('K3', 'Spojovací regál K3', 'K', 13.6, 10.5, 'x', 1.2, 'near', 4, RACK_COLORS.white, undefined, 'Konec uličky mezi S3 a S4, u stěny s okny');
shelfRack('E1', 'Regál E1', 'E', 19.4, 0, 'z', 1.8, 'near', 4, RACK_COLORS.black, undefined, 'Kolmo ke zdi u konce řady A');
shelfRack('E2', 'Regál E2', 'E', 21.4, 0, 'z', 1.8, 'near', 4, RACK_COLORS.black, undefined, 'Kolmo ke zdi u konce řady A');

// ---------- floor zones (pallets on the floor, chosen on the map)
const ZONES: [string, string, number, number, number, number][] = [
	['Z1', 'Před oknem mezi A1 a B1', 0.1, 1.3, 1.2, 1.2],
	['Z2', 'Mezi E1 a E2', 20.0, 0.2, 1.3, 1.3],
	['Z3', 'Střed haly', 3.5, 1.9, 9.5, 2.7],
	['Z4', 'Ulička B–C', 1.15, 5.6, 2.4, 5.2],
	['Z5', 'Ulička D–S1', 5.65, 6.4, 2.45, 3.5]
];
for (const [id, name, x, z, w, d] of ZONES)
	racks.push({
		id,
		type: 'zone',
		title: `Palety na zemi: ${name}`,
		group: 'Z',
		x,
		z,
		axis: 'x',
		length: w,
		depth: d,
		front: 'near',
		height: 0,
		color: 0x8f969e,
		levels: [{ code: id, n: 1, y: 0, h: 1.6, kind: 'floor' }]
	});

export const RACKS: readonly Rack[] = racks;

/** fixed objects drawn on the map (no positions) */
export const PROPS = [
	{ name: 'Paletový vozík', x: 6.7, z: 10.0, w: 0.8, d: 1.4, h: 1.3, color: 0xf2b705 },
	{ name: 'Vysokozdvižný vozík', x: 16.4, z: 8.4, w: 1.2, d: 2.6, h: 1.3, color: 0xe0622a },
	{ name: 'PC', x: HALL.w - 1.7, z: 2.0, w: 1.6, d: 0.8, h: 0.8, color: 0x7d6a52 },
	{ name: 'Balicí stůl', x: HALL.w - 1.1, z: 2.9, w: 1.0, d: 3.9, h: 0.85, color: 0xa9b0b8 }
];

// ---------- positions

export type Location = { code: string; rack: Rack; level: Level; label: string; printable: boolean };

const LOCS = new Map<string, Location>();
for (const rack of racks)
	for (const level of rack.levels) {
		let label: string;
		if (rack.type === 'pallet') {
			const what = level.n === 1 && !rack.beams?.includes(0.15) ? 'podlaha' : level.kind === 'boxes' ? 'krabice' : 'palety';
			label = `${rack.title} · patro ${level.n} (${what})`;
		} else if (rack.type === 'shelf') label = `${rack.title} · police ${level.n} z ${rack.levels.length} (1 = dole)`;
		else label = rack.title;
		LOCS.set(level.code, { code: level.code, rack, level, label, printable: rack.type !== 'zone' });
	}

export const LOCATIONS: readonly Location[] = [...LOCS.values()];

/** Scanned/typed text -> position code, or null when it isn't one of ours */
export function parseLocation(raw: string): string | null {
	const s = raw.trim().toUpperCase().replace(/^POZ[:\s]*/, '');
	return LOCS.has(s) ? s : null;
}
export const getLocation = (code: string) => LOCS.get(code.toUpperCase()) ?? null;

/** Local rack coordinates (u along the length, v across the depth) -> world x/z */
export function toWorld(rack: Pick<Rack, 'x' | 'z' | 'axis' | 'depth'>, u: number, v: number) {
	return rack.axis === 'x' ? { x: rack.x + u, z: rack.z + v } : { x: rack.x + rack.depth - v, z: rack.z + u };
}
/** Direction the rack's open side faces (unit vector in x/z) */
export function frontDir(rack: Pick<Rack, 'axis' | 'front'>) {
	const sign = rack.front === 'far' ? 1 : -1; // local +v for 'far'
	return rack.axis === 'x' ? { x: 0, z: sign } : { x: -sign, z: 0 };
}
