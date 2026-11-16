<script lang="ts">
	/** One order / parcel: big stage icons, the carrier's history, the customer's contact */
	import { STAGES, STEPS, glsStage, packetaStage, trackingUrl, type Delivery, type Stage } from '$lib/tracking';
	import CustomerContact from './CustomerContact.svelte';
	import { useBarcodeScanner } from '$lib/scanner.svelte';

	let { order, parcel, onclose }: { order?: string; parcel?: number; onclose: () => void } = $props();

	let d = $state<Delivery | null>(null);
	let err = $state('');
	let loading = $state(true);
	let contactOpen = $state(false);
	let addOpen = $state(false);
	let addValue = $state('');
	let addErr = $state('');
	let adding = $state(false);

	async function load(q: string) {
		loading = true;
		err = '';
		try {
			const r = await (await fetch(`/api/deliveries/detail?${q}`)).json();
			if (r.ok) d = r.delivery;
			else err = r.error;
		} catch (e) {
			err = 'Chyba spojení: ' + (e as Error).message;
		} finally {
			loading = false;
		}
	}
	// svelte-ignore state_referenced_locally
	load(order ? `order=${encodeURIComponent(order)}` : `parcel=${parcel}`);

	async function add(raw = addValue) {
		if (!raw.trim() || adding) return;
		adding = true;
		addErr = '';
		try {
			const r = await (await fetch(`/api/deliveries/track?number=${encodeURIComponent(raw)}&order=${encodeURIComponent(d?.orderNumber ?? '')}`)).json();
			if (!r.ok) addErr = r.error;
			else {
				addOpen = false;
				addValue = '';
				await load(`order=${encodeURIComponent(d?.orderNumber ?? '')}`);
			}
		} finally {
			adding = false;
		}
	}

	useBarcodeScanner({ onScan: (c) => (addOpen ? add(c) : null), enabled: () => !contactOpen });

	const step = $derived(d ? STAGES[d.stage].step : 0);
	const bad = $derived(d ? ['problem', 'returned', 'cancelled'].includes(d.stage) : false);
	const t = (iso: string | null) =>
		iso ? new Date(iso).toLocaleString('cs-CZ', { timeZone: 'Europe/Prague', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
	const until = (s: string | null) => (s ? new Date(s).toLocaleDateString('cs-CZ', { timeZone: 'Europe/Prague', weekday: 'long', day: 'numeric', month: 'numeric' }) : '');
	const stageOf = (s: string) => STAGES[s as Stage] ?? STAGES.label;
</script>

<div class="fixed inset-0 z-40 flex flex-col bg-gray-950">
	<div class="flex items-center gap-2 border-b border-gray-800 p-2">
		<button class="rounded-lg bg-gray-800 px-4 py-2.5 text-lg font-black" onclick={onclose}>←</button>
		<div class="min-w-0 flex-1">
			<div class="truncate text-base font-black">{d?.orderNumber || 'Zásilka'}</div>
			<div class="truncate text-xs text-gray-400">{d?.name ?? ''}{d?.city ? ` · ${d.city}` : ''}</div>
		</div>
	</div>

	<div class="flex flex-1 flex-col gap-3 overflow-auto p-3">
		{#if loading && !d}
			<div class="py-10 text-center text-gray-400">⏳ Ptám se dopravce…</div>
		{:else if err}
			<div class="rounded-lg bg-red-900/60 p-3 font-bold text-red-200">{err}</div>
		{/if}

		{#if d}
			{@const s = STAGES[d.stage]}
			<!-- the answer for the phone call, big -->
			<div class="flex items-center gap-3 rounded-2xl p-4 {s.tone}">
				<span class="text-5xl leading-none">{s.icon}</span>
				<div class="min-w-0">
					<div class="text-xl leading-tight font-black">{s.label}</div>
					<div class="text-sm opacity-90">{d.carrier}{d.note ? ` · ${d.note}` : ''}</div>
				</div>
			</div>

			<!-- steps -->
			<div class="grid grid-cols-6 gap-1">
				{#each STEPS as st, i (st.label)}
					{@const reached = !bad && d.stage !== 'cancelled' && i <= step}
					<div class="flex flex-col items-center gap-0.5">
						<div
							class="flex h-11 w-11 items-center justify-center rounded-full text-2xl {reached
								? i === step
									? 'bg-white/90 ring-4 ring-sky-400'
									: 'bg-emerald-800'
								: 'bg-gray-800 opacity-40 grayscale'}"
						>
							{st.icon}
						</div>
						<div class="text-center text-[9px] leading-tight {reached ? 'text-gray-200' : 'text-gray-600'}">{st.label}</div>
					</div>
				{/each}
			</div>

			{#each d.parcels as p (p.id)}
				{@const ps = stageOf(p.stage)}
				<div class="flex flex-col gap-2 rounded-xl bg-gray-900 p-3">
					<div class="flex flex-wrap items-center gap-2">
						<span class="rounded-full px-2 py-0.5 text-xs font-black {ps.tone}">{ps.icon} {ps.label}</span>
						<span class="font-mono text-sm font-bold">{p.carrier === 'GLS' ? 'GLS' : 'Zásilkovna'} {p.number}</span>
						<a class="ml-auto text-xs text-sky-300 underline" href={trackingUrl(p.carrier, p.number)} target="_blank" rel="noreferrer">web dopravce ↗</a>
					</div>
					{#if p.stage === 'pickup' && p.storedUntil}
						<div class="rounded-lg bg-amber-500/20 px-2.5 py-1.5 text-sm font-bold text-amber-200">📍 Na výdejním místě do {until(p.storedUntil)}</div>
					{/if}
					{#if p.cod > 0}<div class="text-sm text-gray-300">💵 Dobírka {p.cod.toLocaleString('cs-CZ')} Kč</div>{/if}
					{#if p.error}<div class="text-xs text-red-300">⚠ {p.error}</div>{/if}
					{#if p.history?.length}
						<ol class="flex flex-col gap-1.5 border-l-2 border-gray-700 pl-3">
							{#each p.history as h, i (i)}
								{@const es = p.carrier === 'GLS' ? glsStage(h.code) : packetaStage(h.code)}
								<li class="text-sm {i === 0 ? 'font-bold text-white' : 'text-gray-400'}">
									<span class="mr-1">{es ? STAGES[es].icon : '•'}</span>{h.text}
									<div class="text-[11px] font-normal text-gray-500">{t(h.at)}{h.place ? ` · ${h.place}` : ''}</div>
								</li>
							{/each}
						</ol>
					{:else if !p.error}
						<div class="text-xs text-gray-500">Dopravce zatím nehlásí žádný pohyb.</div>
					{/if}
				</div>
			{/each}

			{#if d.orderNumber}
				{#if addOpen}
					<div class="flex flex-col gap-2 rounded-xl border border-sky-700 bg-gray-900 p-3">
						<div class="text-sm font-bold">📷 Pípni čárový kód ze štítku, nebo napiš číslo</div>
						<form
							class="flex gap-2"
							onsubmit={(e) => {
								e.preventDefault();
								add();
							}}
						>
							<!-- svelte-ignore a11y_autofocus -->
							<input class="inp flex-1 font-mono" placeholder="Z1234567890 / 5045115063" bind:value={addValue} autofocus />
							<button class="btn bg-sky-700 px-4" disabled={adding}>{adding ? '…' : 'OK'}</button>
						</form>
						{#if addErr}<div class="text-sm text-red-300">{addErr}</div>{/if}
					</div>
				{/if}
			{/if}
		{/if}
	</div>

	{#if d}
		<div class="grid grid-cols-2 gap-2 border-t border-gray-800 p-2">
			{#if d.orderId}
				<button class="btn bg-gray-800 py-3.5 text-base font-black" onclick={() => (contactOpen = true)}>👤 Kontakt</button>
			{/if}
			{#if d.orderNumber}
				<button class="btn bg-gray-800 py-3.5 text-base font-black" onclick={() => (addOpen = !addOpen)}>➕ Číslo zásilky</button>
			{/if}
			{#if d.orderId}
				<a href="/picking/{d.orderId}" class="btn bg-gray-800 py-3.5 text-center text-base font-black">📋 Objednávka</a>
			{/if}
			<button
				class="btn bg-sky-800 py-3.5 text-base font-black"
				disabled={loading}
				onclick={() => d && load(d.orderNumber ? `order=${encodeURIComponent(d.orderNumber)}` : `parcel=${d.parcels[0]?.id}`)}
				>{loading ? '⏳' : '↻'} Obnovit</button
			>
		</div>
	{/if}
</div>

{#if contactOpen && d?.orderId}
	<CustomerContact orderId={d.orderId} onclose={() => (contactOpen = false)} />
{/if}
