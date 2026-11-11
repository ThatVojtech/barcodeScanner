import { randomBytes, randomInt } from 'node:crypto';
import { and, eq, gt, isNotNull } from 'drizzle-orm';
import { db } from './db';
import { devices } from './db/schema';

export const DEVICE_COOKIE = 'wms_dev';
const ENROLL_MINUTES = 30;
const lastSeenWrites = new Map<number, number>();

/** Admin: creates a device slot with a one-time 6-digit enrollment code */
export async function createDeviceEnrollment(name: string) {
	const code = String(randomInt(0, 1e6)).padStart(6, '0');
	const [row] = await db
		.insert(devices)
		.values({ name, enrollCode: code, enrollExpires: new Date(Date.now() + ENROLL_MINUTES * 60e3) })
		.returning();
	return row;
}

/** Admin: new code for an existing device (re-enrollment after clearing Chrome data); old token stops working */
export async function renewDeviceEnrollment(id: number) {
	const code = String(randomInt(0, 1e6)).padStart(6, '0');
	await db
		.update(devices)
		.set({ token: null, enrollCode: code, enrollExpires: new Date(Date.now() + ENROLL_MINUTES * 60e3), blocked: false })
		.where(eq(devices.id, id));
	return code;
}

/** PDA: exchanges a valid enrollment code for a device token */
export async function enrollDevice(code: string) {
	if (!/^\d{6}$/.test(code)) return null;
	const [dev] = await db
		.select()
		.from(devices)
		.where(and(eq(devices.enrollCode, code), isNotNull(devices.enrollExpires), gt(devices.enrollExpires, new Date())))
		.limit(1);
	if (!dev) return null;
	const token = randomBytes(32).toString('hex');
	await db
		.update(devices)
		.set({ token, enrollCode: null, enrollExpires: null, lastSeen: new Date() })
		.where(eq(devices.id, dev.id));
	return { token, name: dev.name };
}

/** Request check: returns the device when the cookie belongs to an allowed (not blocked) device */
export async function getDevice(token: string | undefined) {
	if (!token) return null;
	const [dev] = await db.select().from(devices).where(eq(devices.token, token)).limit(1);
	if (!dev || dev.blocked) return null;
	const last = lastSeenWrites.get(dev.id) ?? 0;
	if (Date.now() - last > 5 * 60e3) {
		lastSeenWrites.set(dev.id, Date.now());
		await db.update(devices).set({ lastSeen: new Date() }).where(eq(devices.id, dev.id));
	}
	return { id: dev.id, name: dev.name, callMode: dev.callMode === 'call' ? ('call' as const) : ('qr' as const) };
}
