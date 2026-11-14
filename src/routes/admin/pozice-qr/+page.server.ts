import QRCode from 'qrcode';
import { LOCATIONS } from '$lib/warehouse/layout';

/** All position QR labels (the QR contains just the position code, e.g. "S1A1-3") */
export const load = async () => {
	const labels = await Promise.all(
		LOCATIONS.filter((l) => l.printable).map(async (l) => ({
			code: l.code,
			label: l.label,
			group: l.rack.group,
			rack: l.rack.id,
			// level pictogram: all levels of the rack bottom-up, this one filled (the top store of A5–A7 drawn dashed)
			level: l.level.n,
			levels: l.rack.levels.length + (l.rack.topStore ? 1 : 0),
			topStore: Boolean(l.rack.topStore),
			pallet: l.rack.type === 'pallet',
			svg: await QRCode.toString(l.code, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' })
		}))
	);
	return { labels };
};
