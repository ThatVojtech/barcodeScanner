<script lang="ts">
	/**
	 * Picking order paid at the counter: the order's total from Pohoda goes to the card terminal
	 * with the order number. Waits for the result like the pokladna does.
	 */
	import { onDestroy } from 'svelte';
	import { ok, buzz, error } from '$lib/feedback.svelte';

	type CardPay = { id: number; transId: string | null; status: string; reversed: boolean; price: number; error: string | null; cardNumber: string | null };
	let { orderId, onclose, onpaid }: { orderId: number; onclose: () => void; onpaid?: (p: CardPay) => void } = $props();

	let info = $state<{ enabled: boolean; orderNumber?: string; terminal?: string; total?: number | null; totalError?: string | null } | null>(null);
	let pay = $state<CardPay | null>(null);
	let busy = $state(false);
	let msg = $state('');
	let reverseArmed = $state(false);
	let poll: ReturnType<typeof setTimeout> | undefined;
	let closed = false;
	onDestroy(() => {
		closed = true;
		clearTimeout(poll);
	});

	const fmt = (n: number) => n.toLocaleString('cs-CZ', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
	const running = $derived(pay && (pay.status === 'PENDING' || pay.status === 'STARTING'));
	const paid = $derived(pay?.status === 'PAID' && !pay.reversed);

	async function load() {
		try {
			const r = await (await fetch(`/api/comgate/order?orderId=${orderId}`)).json();
			if (!r.ok) {
				msg = r.error;
				info = { enabled: false };
				return;
			}
			info = r;
			pay = r.payment;
			if (running) watch();
		} catch (e) {
			msg = 'Chyba spojení: ' + (e as Error).message;
		}
	}
	load();

	async function send() {
		if (busy || !info?.total) return;
		busy = true;
		msg = '';
		try {
			const r = await (
				await fetch('/api/comgate/order', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ orderId, total: info.total })
				})
			).json();
			if (!r.ok) {
				if (r.total) info.total = r.total;
				msg = r.error;
				error(r.error);
				return;
			}
			pay = r.payment;
			watch();
		} catch (e) {
			msg = 'Chyba spojení: ' + (e as Error).message;
			error(msg);
		} finally {
			busy = false;
		}
	}

	function watch() {
		clearTimeout(poll);
		const p = pay;
		if (!p || closed) return;
		if (p.status === 'PAID' && !p.reversed) {
			msg = '✔ Zaplaceno kartou';
			ok();
			onpaid?.(p);
			return;
		}
		if (p.status === 'CANCELLED' || p.status === 'FAILED' || p.reversed) {
			msg = p.reversed ? 'Platba stornována' : `Platba neproběhla${p.error ? ': ' + p.error : ''}`;
			if (!p.reversed) buzz();
			pay = null;
			return;
		}
		poll = setTimeout(async () => {
			try {
				const r = await (await fetch(`/api/comgate/payment/${p.id}`)).json();
				if (r.ok && pay?.id === p.id) pay = r.payment;
			} catch {
				// ask again
			}
			if (pay?.id === p.id) watch();
		}, 1500);
	}

	async function reverse() {
		if (!pay || busy) return;
		if (!reverseArmed) {
			reverseArmed = true;
			setTimeout(() => (reverseArmed = false), 4000);
			return;
		}
		reverseArmed = false;
		busy = true;
		try {
			const r = await (
				await fetch(`/api/comgate/payment/${pay.id}`, {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ action: 'reverse' })
				})
			).json();
			if (!r.ok) return error(r.error);
			pay = null;
			msg = 'Platba stornována – peníze se vrátí na kartu';
			ok();
		} finally {
			busy = false;
		}
	}
</script>

<div class="fixed inset-0 z-40 flex flex-col justify-between bg-gray-950 p-2.5">
	<div class="flex items-center justify-between">
		<h2 class="text-base font-black">💳 Platba kartou{info?.orderNumber ? ` – ${info.orderNumber}` : ''}</h2>
		{#if !running}
			<button class="rounded-lg bg-gray-800 px-2.5 py-1 text-xs font-bold" onclick={onclose}>✕ Zavřít</button>
		{/if}
	</div>

	<div class="flex flex-col gap-3 text-center">
		{#if !info}
			<div class="text-sm text-gray-400">Načítám částku z Pohody…</div>
		{:else if !info.enabled}
			<div class="rounded-xl bg-gray-900 p-3 text-sm text-gray-300">{msg || 'Platební terminál není nastavený'}</div>
		{:else}
			<div class="rounded-xl bg-gray-900 p-3">
				<div class="text-xs text-gray-400">Celkem k zaplacení (podle objednávky v Pohodě)</div>
				{#if pay}
					<div class="text-4xl font-black text-white">{fmt(pay.price / 100)} Kč</div>
				{:else if info.total}
					<div class="text-4xl font-black text-white">{fmt(info.total)} Kč</div>
				{:else}
					<div class="text-sm font-bold text-red-300">{info.totalError ?? 'Částku se nepodařilo zjistit'}</div>
				{/if}
				<div class="mt-1 text-[11px] text-gray-500">včetně dopravy a slev – stejná částka jako na faktuře</div>
			</div>
			{#if running}
				<div class="rounded-xl bg-indigo-950 p-4 ring-1 ring-indigo-500/50">
					<div class="text-2xl font-black text-indigo-200">⏳ Zákazník platí na terminálu…</div>
					<div class="mt-1 text-xs text-indigo-300/80">Zrušit jde jen na terminálu.</div>
				</div>
			{:else if paid}
				<div class="rounded-xl bg-emerald-950 p-4 ring-1 ring-emerald-500/50">
					<div class="text-2xl font-black text-emerald-200">✔ Zaplaceno kartou</div>
					<div class="mt-1 text-xs text-emerald-300/80">{pay?.cardNumber ?? ''} · Comgate {pay?.transId}</div>
				</div>
			{:else if info.terminal && info.terminal !== 'ONLINE'}
				<div class="rounded-xl bg-amber-950/60 p-2 text-xs font-bold text-amber-300">
					⚠ Terminál hlásí: {info.terminal === 'BUSY' ? 'zaneprázdněn' : info.terminal === 'OFFLINE' ? 'nepřipojen' : info.terminal}
				</div>
			{/if}
			{#if msg && !paid}
				<div class="rounded-xl bg-red-900/60 p-2 text-sm font-bold text-red-200">{msg}</div>
			{/if}
		{/if}
	</div>

	<div class="flex flex-col gap-1.5">
		{#if info?.enabled && !running && !paid}
			<button class="btn bg-indigo-600 py-4 text-lg font-black" disabled={busy || !info.total} onclick={send}>
				{busy ? 'Posílám na terminál…' : '💳 Poslat na terminál'}
			</button>
		{/if}
		{#if paid}
			<button class="btn bg-emerald-700 py-4 text-lg font-black" onclick={onclose}>Hotovo</button>
			<button class="btn py-2 text-xs {reverseArmed ? 'bg-red-600' : 'bg-gray-800'}" disabled={busy} onclick={reverse}>
				{reverseArmed ? 'Opravdu stornovat? Ťukni znovu' : 'Stornovat platbu (jen do uzávěrky)'}
			</button>
		{/if}
	</div>
</div>
