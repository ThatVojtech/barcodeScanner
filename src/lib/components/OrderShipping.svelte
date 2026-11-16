<script lang="ts">
	/**
	 * Parcel for a picking order – only with the carrier written in the order (GLS → GLS label,
	 * Zásilkovna → Zásilkovna label, Osobní odběr → no label). Recipient + COD from Pohoda, label to the Zebra.
	 */
	import { ok, error } from '$lib/feedback.svelte';
	import { carrierLabel, type Carrier } from '$lib/carrier';

	type Shipment = { id: number; carrier: string; parcelNumber: string | null; packages: number; cod: number; printJobId: number | null };
	type Rcp = { name: string; street: string; city: string; zip: string; country: string; phone: string; email: string };
	let { orderId, onclose, onchange }: { orderId: number; onclose: () => void; onchange?: (n: number) => void } = $props();

	let info = $state<{ carrier: Carrier; blocked: string | null; recipient?: Rcp; cod?: number; currency?: string; shipments: Shipment[] } | null>(null);
	let err = $state('');
	let msg = $state('');
	let packages = $state(1);
	let weight = $state(0);
	let confirmNone = $state(false);
	let busy = $state(false);
	let cancelArmed = $state<number | null>(null);

	const isPacketa = $derived(info?.carrier.kind === 'packeta');
	const carrierName = (c: string) => (c === 'PACKETA' ? 'Zásilkovna' : c);

	async function load() {
		try {
			const r = await (await fetch(`/api/shipping/${orderId}`)).json();
			if (r.ok) {
				info = r;
				onchange?.(r.shipments.length);
			} else err = r.error;
		} catch (e) {
			err = 'Chyba spojení: ' + (e as Error).message;
		}
	}
	load();

	async function post(body: object) {
		busy = true;
		msg = '';
		try {
			const r = await (
				await fetch(`/api/shipping/${orderId}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
			).json();
			if (!r.ok) {
				error(r.error);
				msg = r.error;
				if (r.cod != null && info) info.cod = r.cod;
				return null;
			}
			ok();
			return r;
		} catch (e) {
			msg = 'Chyba spojení: ' + (e as Error).message;
			error(msg);
			return null;
		} finally {
			busy = false;
		}
	}

	async function create() {
		if (!info) return;
		const carrier = isPacketa ? 'packeta' : 'gls';
		const r = await post({ action: 'create', carrier, packages, weight, cod: info.cod ?? 0, confirmNone });
		if (!r) return;
		msg = r.warning ?? `✔ Zásilka ${r.shipment.parcelNumber} vytvořena – štítek ${isPacketa ? 'Zásilkovny' : 'GLS'} se tiskne na Zebře`;
		await load();
	}
	async function reprint(s: Shipment) {
		if (await post({ action: 'reprint', shipmentId: s.id })) msg = '✔ Štítek znovu poslán na Zebru';
	}
	async function cancel(s: Shipment) {
		if (cancelArmed !== s.id) {
			cancelArmed = s.id;
			setTimeout(() => (cancelArmed = null), 4000);
			return;
		}
		cancelArmed = null;
		if (await post({ action: 'cancel', shipmentId: s.id })) {
			msg = `Zásilka u ${s.carrier === 'PACKETA' ? 'Zásilkovny' : 'GLS'} zrušena – štítek vyhoď`;
			await load();
		}
	}
	const fmt = (n: number) => n.toLocaleString('cs-CZ', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
	const money = $derived(!info?.currency || info.currency === 'CZK' ? 'Kč' : info.currency === 'EUR' ? '€' : info.currency);
	const canCreate = $derived(
		!!info && !info.blocked && !!info.recipient && !info.shipments.length && (!isPacketa || weight > 0) && (info.carrier.kind !== 'none' || confirmNone)
	);
</script>

<div class="fixed inset-0 z-40 flex flex-col gap-2 overflow-auto bg-gray-950 p-2.5">
	<div class="flex items-center justify-between">
		<h2 class="text-base font-black">{info ? carrierLabel(info.carrier) : '🚚 Doprava'}</h2>
		<button class="rounded-lg bg-gray-800 px-2.5 py-1 text-xs font-bold" onclick={onclose}>✕ Zavřít</button>
	</div>

	{#if err}
		<div class="rounded-lg bg-red-900/60 p-2 text-sm font-bold text-red-200">{err}</div>
	{:else if !info}
		<div class="p-4 text-center text-sm text-gray-400">Načítám z Pohody…</div>
	{:else}
		{#if info.carrier.text}
			<div class="text-xs text-gray-400">Doprava v objednávce: <b class="text-sky-300">{info.carrier.text}</b></div>
		{/if}

		{#each info.shipments as s (s.id)}
			<div class="flex flex-col gap-1.5 rounded-lg bg-emerald-950 p-2.5 ring-1 ring-emerald-500/40">
				<div class="text-sm font-black text-emerald-200">✔ {carrierName(s.carrier)} – zásilka {s.parcelNumber}</div>
				<div class="text-xs text-emerald-300/80">{s.packages} {s.packages === 1 ? 'balík' : 'balíky'}{s.cod ? ` · dobírka ${fmt(s.cod)} ${money}` : ''}</div>
				<div class="flex gap-1.5">
					<button class="btn flex-1 bg-gray-700 py-2 text-xs" disabled={busy} onclick={() => reprint(s)}>🖨 Tisknout znovu</button>
					<button class="btn flex-1 py-2 text-xs {cancelArmed === s.id ? 'bg-red-600' : 'bg-gray-800'}" disabled={busy} onclick={() => cancel(s)}>
						{cancelArmed === s.id ? 'Opravdu zrušit? Ťukni znovu' : 'Zrušit zásilku'}
					</button>
				</div>
			</div>
		{/each}

		{#if info.blocked}
			<div class="rounded-lg p-3 text-sm font-bold {info.carrier.kind === 'pickup' ? 'bg-gray-900 text-gray-200' : 'bg-amber-900/60 text-amber-100'}">
				{info.carrier.kind === 'pickup' ? '🏪 ' : '⚠ '}{info.blocked}
			</div>
		{:else}
			{#if info.recipient}
				<div class="rounded-lg bg-gray-900 px-3 py-2 text-sm">
					<div class="text-[10px] font-bold tracking-wide text-gray-400 uppercase">Příjemce</div>
					<div class="font-bold text-white">{info.recipient.name}</div>
					{#if info.carrier.kind === 'packeta' && !info.carrier.home}
						<div class="font-bold text-amber-300">📍 výdejní místo Zásilkovny č. {info.carrier.addressId}</div>
					{:else}
						<div class="text-gray-300">{info.recipient.street}</div>
						<div class="text-gray-300">{info.recipient.zip} {info.recipient.city}{info.recipient.country !== 'CZ' ? ` · ${info.recipient.country}` : ''}</div>
					{/if}
					<div class="text-xs text-gray-400">{info.recipient.phone} {info.recipient.email}</div>
				</div>
			{/if}
			<div class="rounded-lg px-3 py-2 text-sm font-bold {info.cod ? 'bg-amber-900/60 text-amber-200' : 'bg-gray-900 text-gray-300'}">
				{info.cod ? `💰 Dobírka ${fmt(info.cod)} ${money}` : 'Bez dobírky'}
			</div>

			{#if !info.shipments.length}
				{#if info.carrier.kind === 'none'}
					<button
						class="rounded-lg p-2.5 text-left text-sm font-bold {confirmNone ? 'bg-amber-600 text-black' : 'bg-amber-900/60 text-amber-100'}"
						onclick={() => (confirmNone = !confirmNone)}
					>
						{confirmNone ? '☑' : '☐'} Objednávka nemá v Pohodě žádnou dopravu. Opravdu ji posílám přes GLS?
					</button>
				{/if}
				{#if isPacketa}
					<div class="flex items-center gap-1.5 rounded-lg bg-gray-900 px-3 py-2">
						<span class="flex-1 text-sm font-bold">Váha balíku</span>
						{#each [1, 2, 3, 5] as n (n)}
							<button class="h-10 min-w-10 rounded-lg px-1.5 text-base font-black {weight === n ? 'bg-blue-600 text-white' : 'bg-gray-800 text-gray-300'}" onclick={() => (weight = n)}
								>{n === 5 ? '≤5' : `≤${n}`} kg</button
							>
						{/each}
					</div>
				{:else}
					<div class="flex items-center gap-2 rounded-lg bg-gray-900 px-3 py-2">
						<span class="flex-1 text-sm font-bold">Počet balíků</span>
						{#each [1, 2, 3, 4] as n (n)}
							<button class="h-10 w-10 rounded-lg text-lg font-black {packages === n ? 'bg-blue-600 text-white' : 'bg-gray-800 text-gray-300'}" onclick={() => (packages = n)}>{n}</button>
						{/each}
					</div>
				{/if}
			{/if}
		{/if}

		{#if msg}
			<div class="rounded-lg p-2 text-sm font-bold {msg.startsWith('✔') ? 'bg-emerald-900/60 text-emerald-200' : 'bg-red-900/60 text-red-200'}">{msg}</div>
		{/if}
		{#if !info.blocked && !info.shipments.length}
			<button class="btn mt-auto py-4 text-lg font-black {isPacketa ? 'bg-red-600' : 'bg-indigo-600'}" disabled={busy || !canCreate} onclick={create}>
				{busy ? 'Vytvářím zásilku…' : isPacketa ? (weight ? '📦 Vytvořit zásilku a tisknout štítek Zásilkovny' : 'Vyber váhu balíku') : '🚚 Vytvořit zásilku a tisknout štítek GLS'}
			</button>
		{/if}
	{/if}
</div>
