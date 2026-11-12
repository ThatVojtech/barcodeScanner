import QRCode from 'qrcode';
import { LOCATIONS } from '$lib/warehouse/layout';

/** All position QR labels (the QR contains just the position code, e.g. "S1A1-3") */
export const load = async () => {
	const labels = await Promise.all(
		LOCATIONS.filter((l) => l.printable).map(async (l) => ({
			code: l.code,
			label: l.label,
			group: l.rack.group,
			svg: await QRCode.toString(l.code, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' })
		}))
	);
	return { labels };
};
