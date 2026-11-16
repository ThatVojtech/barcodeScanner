import { ensureDb } from '$lib/server/db';
import { json, redirect, type Handle, type HandleServerError } from '@sveltejs/kit';
import { logError } from '$lib/server/errorlog';
import { ADMIN_COOKIE, OPERATOR_COOKIE, getSession, purgeExpiredSessions } from '$lib/server/auth';

import { startBackupSchedule } from '$lib/server/backup';
import { startOrderSyncSchedule } from '$lib/server/orderSync';
import { startCatalogSchedule } from '$lib/server/catalog';
import { startGymCards } from '$lib/server/gym/cards';
import { DEVICE_COOKIE, getDevice } from '$lib/server/devices';
import { handleDav } from '$lib/server/carddav';

startBackupSchedule();
startOrderSyncSchedule();
startCatalogSchedule();
startGymCards();
let lastPurge = 0;

export const handle: Handle = async ({ event, resolve }) => {
	await ensureDb();
	if (Date.now() - lastPurge > 3600e3) {
		lastPurge = Date.now();
		purgeExpiredSessions().catch(() => {});
	}

	const opSession = await getSession(event.cookies.get(OPERATOR_COOKIE));
	const adminSession = await getSession(event.cookies.get(ADMIN_COOKIE));
	event.locals.operator = opSession?.operator ?? null;
	event.locals.isAdmin = Boolean(adminSession?.isAdmin);

	const path = event.url.pathname;

	// customer address book for phones (CardDAV) – its own login, no device / PIN
	if (path.startsWith('/dav/') || path === '/dav' || path.startsWith('/.well-known/carddav')) {
		return handleDav(event.request, path);
	}

	// Admin area (PC): password-protected
	if (path.startsWith('/admin') && path !== '/admin/login' && !event.locals.isAdmin) {
		redirect(303, '/admin/login');
	}

	// The warehouse app itself runs only on enrolled devices (an admin session on the PC may use it too)
	event.locals.device = await getDevice(event.cookies.get(DEVICE_COOKIE));
	// the label print agent on the warehouse PC proves itself with PRINT_AGENT_TOKEN instead
	const deviceFree = path.startsWith('/admin') || path === '/device' || path === '/api/device/enroll' || path.startsWith('/api/print-agent/');
	if (!deviceFree && !event.locals.device && !event.locals.isAdmin) {
		if (path.startsWith('/api/')) {
			return json({ ok: false, deviceBlocked: true, error: 'Zařízení není povoleno' }, { status: 403 });
		}
		redirect(303, '/device');
	}

	// Every write on the PDA API must come from a logged-in operator
	const isWrite = event.request.method !== 'GET' && event.request.method !== 'HEAD';
	const loginFree = path === '/api/client-error' || path.startsWith('/api/auth/') || path.startsWith('/api/device/') || path.startsWith('/api/print-agent/');
	if (isWrite && path.startsWith('/api/') && !loginFree && !event.locals.operator) {
		return json({ ok: false, needLogin: true, error: 'Nepřihlášen – zadej PIN' }, { status: 401 });
	}

	return resolve(event);
};

/** server errors (500) go to errors.log in the app folder – the launchd service has no console */
export const handleError: HandleServerError = ({ error, event, status, message }) => {
	if (status !== 404) logError('server', event.url.pathname + event.url.search, error, { status, message });
};
