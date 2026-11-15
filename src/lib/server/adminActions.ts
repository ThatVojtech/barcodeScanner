/** Admin form actions (shared by the admin pages – each page picks the ones it uses) */
import { fail, redirect, type Actions } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { activityLog, operators } from '$lib/server/db/schema';
import { ADMIN_COOKIE, deleteSession, isValidPin, pinConflict } from '$lib/server/auth';
import { createBackup } from '$lib/server/backup';
import { getCatalogStatus, runCatalogSync } from '$lib/server/catalog';
import { queueZpl, reprintJob, testLabelZpl } from '$lib/server/printing';
import { contactCount } from '$lib/server/contacts';
import { syncOpenOrdersFromPohoda } from '$lib/server/pohoda';
import {
	refreshCardPayment,
	reverseCardPayment,
	startCardPayment,
	terminalClosing,
	terminalState
} from '$lib/server/comgate';
import { logActivity } from '$lib/server/auth';
import { devices } from '$lib/server/db/schema';
import { createDeviceEnrollment, renewDeviceEnrollment } from '$lib/server/devices';
import { askOnScan, setAskOnScan } from '$lib/server/locations';
import { setCostMarkup } from '$lib/server/pricing';

const CODE_RE = /^[A-Z0-9]{1,8}$/;

function readOperatorForm(fd: FormData) {
	return {
		name: String(fd.get('name') ?? '').trim(),
		code: String(fd.get('code') ?? '').trim().toUpperCase(),
		pin: String(fd.get('pin') ?? '').trim(),
		canBank: fd.get('canBank') === 'on'
	};
}

async function codeTaken(code: string, exceptId?: number) {
	const [dup] = await db.select({ id: operators.id }).from(operators).where(eq(operators.code, code));
	return Boolean(dup && dup.id !== exceptId);
}

/** All admin form actions; every admin page exposes the ones its forms use */
export const adminActions = {
	create: async ({ request }) => {
		const { name, code, pin, canBank } = readOperatorForm(await request.formData());
		if (!name || !CODE_RE.test(code)) return fail(400, { error: 'Vyplň jméno a zkratku (A–Z, 0–9, max 8 znaků)' });
		if (!isValidPin(pin)) return fail(400, { error: 'PIN musí mít 3–8 číslic' });
		const clash = await pinConflict(pin);
		if (clash) return fail(400, { error: clash });
		if (await codeTaken(code)) return fail(400, { error: `Zkratka ${code} už existuje` });
		await db.insert(operators).values({ name, code, pin, canBank });
		return { success: `Skladník ${name} (${code}) přidán` };
	},
	update: async ({ request }) => {
		const fd = await request.formData();
		const id = Number(fd.get('id'));
		const { name, code, pin, canBank } = readOperatorForm(fd);
		const set: Partial<typeof operators.$inferInsert> = { canBank };
		if (name) set.name = name;
		if (code) {
			if (!CODE_RE.test(code)) return fail(400, { error: 'Zkratka: A–Z, 0–9, max 8 znaků' });
			if (await codeTaken(code, id)) return fail(400, { error: `Zkratka ${code} už existuje` });
			set.code = code;
		}
		if (pin) {
			if (!isValidPin(pin)) return fail(400, { error: 'PIN musí mít 3–8 číslic' });
			const clash = await pinConflict(pin, id);
			if (clash) return fail(400, { error: clash });
			set.pin = pin;
			set.pinHash = '';
		}
		if (Object.keys(set).length) await db.update(operators).set(set).where(eq(operators.id, id));
		return { success: 'Uloženo' };
	},
	toggle: async ({ request }) => {
		const id = Number((await request.formData()).get('id'));
		const [op] = await db.select().from(operators).where(eq(operators.id, id));
		if (!op) return fail(404, { error: 'Skladník nenalezen' });
		await db.update(operators).set({ active: !op.active }).where(eq(operators.id, id));
		return { success: op.active ? `${op.name} deaktivován` : `${op.name} znovu aktivní` };
	},
	/** Delete only operators with no activity yet (typos / tests); otherwise deactivate */
	remove: async ({ request }) => {
		const id = Number((await request.formData()).get('id'));
		const [used] = await db.select({ id: activityLog.id }).from(activityLog).where(eq(activityLog.operatorId, id)).limit(1);
		if (used) return fail(400, { error: 'Skladník už má záznamy v logu – místo smazání ho deaktivuj' });
		await db.delete(operators).where(eq(operators.id, id));
		return { success: 'Skladník smazán' };
	},
	deviceAdd: async ({ request }) => {
		const name = String((await request.formData()).get('name') ?? '').trim();
		if (!name) return fail(400, { error: 'Pojmenuj zařízení (např. PDA 1)' });
		const d = await createDeviceEnrollment(name);
		return { success: `Kód pro ${name}: ${d.enrollCode} (platí 30 minut) – zadej ho na zařízení` };
	},
	deviceRenew: async ({ request }) => {
		const id = Number((await request.formData()).get('id'));
		const code = await renewDeviceEnrollment(id);
		return { success: `Nový kód: ${code} (platí 30 minut). Původní registrace zařízení přestala platit.` };
	},
	deviceBlock: async ({ request }) => {
		const id = Number((await request.formData()).get('id'));
		const [d] = await db.select().from(devices).where(eq(devices.id, id));
		if (!d) return fail(404, { error: 'Zařízení nenalezeno' });
		await db.update(devices).set({ blocked: !d.blocked }).where(eq(devices.id, id));
		return { success: d.blocked ? `${d.name} odblokováno` : `${d.name} zablokováno` };
	},
	costMarkup: async ({ request, locals }) => {
		const v = parseFloat(String((await request.formData()).get('pct') ?? '').replace(',', '.'));
		try {
			await setCostMarkup(v);
		} catch (e) {
			return fail(400, { error: (e as Error).message });
		}
		await logActivity(null, 'settings', 'cost_markup', { pct: v, admin: Boolean(locals.isAdmin) });
		return { success: `Nákupka + ${v} % uloženo` };
	},
	askLocation: async () => {
		const on = !(await askOnScan());
		await setAskOnScan(on);
		return { success: on ? '📍 Pozice se po naskenování vyžaduje' : '📍 Vyžadování pozice vypnuto' };
	},
	deviceCallMode: async ({ request }) => {
		const id = Number((await request.formData()).get('id'));
		const [d] = await db.select().from(devices).where(eq(devices.id, id));
		if (!d) return fail(404, { error: 'Zařízení nenalezeno' });
		const callMode = d.callMode === 'call' ? 'qr' : 'call';
		await db.update(devices).set({ callMode }).where(eq(devices.id, id));
		return { success: `${d.name}: 📞 ${callMode === 'call' ? 'volá přímo z čtečky' : 'ukáže QR kód pro mobil'}` };
	},
	deviceRemove: async ({ request }) => {
		const id = Number((await request.formData()).get('id'));
		await db.delete(devices).where(eq(devices.id, id));
		return { success: 'Zařízení odebráno' };
	},
	backup: async () => {
		try {
			const b = await createBackup();
			return { success: `Záloha ${b.name} vytvořena (${(b.size / 1048576).toFixed(1)} MB)` };
		} catch (e) {
			return fail(500, { error: 'Záloha selhala: ' + (e as Error).message });
		}
	},
	catalog: async () => {
		if ((await getCatalogStatus()).running) return { success: 'Ceník se už stahuje' };
		// runs in the background (a minute or two), like the button in Synchronizace
		runCatalogSync()
			.then((st) => logActivity(null, 'catalog_sync', null, { feed: st.feed?.items, b2b: st.b2b?.ok, images: st.images?.downloaded, admin: true }))
			.catch(() => {});
		return { success: 'Stahuji ceník e-shopu a B2B na pozadí – hotovo za 1–2 minuty' };
	},
	contactsSync: async () => {
		try {
			const r = await syncOpenOrdersFromPohoda();
			return { success: `Staženo ${r.received} objednávek z Pohody – kontakty: ${await contactCount()}` };
		} catch (e) {
			return fail(502, { error: 'Pohoda: ' + (e as Error).message });
		}
	},
	// ---------- label printer (Zebra on the warehouse PC)
	printTest: async () => {
		await queueZpl('Testovací štítek', testLabelZpl());
		return { success: 'Testovací štítek je ve frontě – během pár vteřin by měl vyjet ze Zebry' };
	},
	reprint: async ({ request }) => {
		await reprintJob(Number((await request.formData()).get('id')));
		return { success: 'Štítek znovu ve frontě tisku' };
	},
	// ---------- Comgate terminal test (no order, nothing in Pohoda)
	cgState: async () => {
		try {
			const t = await terminalState();
			return { success: `Terminál: ${t.status}${t.status === 'ONLINE' ? ' – připojen' : ''}` };
		} catch (e) {
			return fail(502, { error: (e as Error).message });
		}
	},
	cgPay: async ({ request }) => {
		const fd = await request.formData();
		const amount = Number(String(fd.get('amount') ?? '1').replace(',', '.'));
		const refId = `TEST-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}`;
		try {
			const p = await startCardPayment({ amountKc: amount, refId });
			await logActivity(null, 'card_payment', refId, { step: 'test', amount, transId: p.transId });
			return { success: `Testovací platba ${amount} Kč odeslána na terminál (${p.transId}) – zaplať kartou a pak dej „Zjistit stav“` };
		} catch (e) {
			return fail(502, { error: (e as Error).message });
		}
	},
	cgRefresh: async ({ request }) => {
		const id = Number((await request.formData()).get('id'));
		try {
			const p = await refreshCardPayment(id);
			return { success: `Platba ${p.transId}: ${p.status}${p.reversed ? ' (stornovaná)' : ''}${p.error ? ' – ' + p.error : ''}` };
		} catch (e) {
			return fail(502, { error: (e as Error).message });
		}
	},
	cgReverse: async ({ request }) => {
		const id = Number((await request.formData()).get('id'));
		try {
			const p = await reverseCardPayment(id);
			await logActivity(null, 'card_payment', p.refId, { step: 'reversed', amount: p.price / 100, transId: p.transId });
			return { success: `Storno odesláno – stav ${p.status}${p.reversed ? ', stornováno' : ''}` };
		} catch (e) {
			return fail(502, { error: (e as Error).message });
		}
	},
	cgClosing: async () => {
		try {
			const r = await terminalClosing();
			await logActivity(null, 'card_closing', String(r.batchNumber), { batch: r.batchData });
			const t = (r.batchData ?? []).map((b) => `${b.curr}: ${b.debitsCount}× platba ${b.debitsAmount / 100} Kč, ${b.creditsCount}× vratka ${b.creditsAmount / 100} Kč`).join('; ');
			return { success: `Uzávěrka č. ${r.batchNumber} hotová${t ? ' – ' + t : ''}` };
		} catch (e) {
			return fail(502, { error: (e as Error).message });
		}
	},
	logout: async ({ cookies }) => {
		await deleteSession(cookies.get(ADMIN_COOKIE));
		cookies.delete(ADMIN_COOKIE, { path: '/' });
		redirect(303, '/admin/login');
	}
} satisfies Actions;

type Name = keyof typeof adminActions;
/** the actions a page's forms use */
export const pick = <K extends Name>(...names: K[]) => Object.fromEntries(names.map((n) => [n, adminActions[n]])) as Pick<typeof adminActions, K>;
