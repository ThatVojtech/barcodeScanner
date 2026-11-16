<script lang="ts">
	/** "Dobrý den, kde mám objednávku?" – search an order by name / number, see where it is */
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { STAGES, parcelGuess, type Delivery, type Stage } from '$lib/tracking';
	import DeliveryDetail from '$lib/components/DeliveryDetail.svelte';
	import { useBarcodeScanner } from '$lib/scanner.svelte';
	import { error } from '$lib/feedback.svelte';

	let { data } = $props();
	// svelte-ignore state_referenced_locally
	let q = $state(data.q);
	// svelte-ignore state_referenced_locally
	let list = $state<Delivery[]>(data.list);
	// svelte-ignore state_referenced_locally
	let counts = $state<Partial<Record<Stage, number>>>(data.counts);
	// svelte-ignore state_referenced_locally
	let total = $state(data.total);
	let only = $state<Stage | null>(null);
	let refreshing = $state(false);
	let refreshErr = $state<string | null>(null);
	let open = $state<{ order?: string; parcel?: number } | null>(null);
	let trackMsg = $state('');

	let seq = 0;
	async function fetchList(refresh = false) {
		const my = ++seq;
		if (refresh) refreshing = true;
		try {
			const r = await (await fetch(`/api/deliveries?q=${encodeURIComponent(q)}${refresh ? '&refresh=1' : ''}`)).json();
			if (my !== seq) return;
			list = r.list;
			counts = r.counts;
			total = r.total;
			if (refresh) refreshErr = r.error;
		} catch (e) {
			if (refresh) refreshErr = (e as Error).message;
		} finally {
			if (refresh) refreshing = false;
		}
	}
	onMount(() => {
		fetchList(true);
		const t = setInterval(() => !open && fetchList(true), 5 * 60_000);
		return () => clearInterval(t);
	});

	let timer: ReturnType<typeof setTimeout>;
	function typed() {
		clearTimeout(timer);
		only = null;
		timer = setTimeout(() => fetchList(), 250);
	}

	async function track(code: string) {
		trackMsg = '⏳ Hledám zásilku…';
		let r;
		try {
			r = await (await fetch(`/api/deliveries/track?number=${encodeURIComponent(code)}`)).json();
		} catch (e) {
			trackMsg = '';
			return error('Chyba spojení: ' + (e as Error).message);
		}
		trackMsg = r.ok ? '' : r.error;
		if (r.ok) open = r.delivery.orderNumber ? { order: r.delivery.orderNumber } : { parcel: r.delivery.parcels[0]?.id };
	}

	useBarcodeScanner({
		onScan: (c) => {
			if (parcelGuess(c)) track(c);
			else {
				q = c;
				typed();
			}
		},
		enabled: () => !open,
		onKey: (k) => k === '0' && goto('/')
	});

	// order of the filter chips: what needs attention first
	const ORDER: Stage[] = ['problem', 'returned', 'pickup', 'out', 'depot', 'transit', 'handed', 'label', 'packed', 'picking', 'waiting', 'delivered', 'cancelled'];
	const shown = $derived(only ? list.filter((d) => d.stage === only) : list);
	const day = (iso: string) => new Date(iso).toLocaleDateString('cs-CZ', { timeZone: 'Europe/Prague', day: 'numeric', month: 'numeric' });
</script>

<svelte:head><title>Kde je zásilka</title></svelte:head>

<div class="flex flex-1 flex-col gap-2 p-2">
	<div class="flex items-center gap-2">
		<a href="/" class="rounded-lg bg-gray-800 px-4 py-2.5 text-lg font-black">←</a>
		<div class="flex-1 text-lg font-black">📞 Kde je zásilka?</div>
		<button class="rounded-lg bg-gray-800 px-3 py-2.5 text-base font-black" disabled={refreshing} onclick={() => fetchList(true)}>{refreshing ? '⏳' : '↻'}</button>
	</div>
	<input
		class="inp text-lg"
		type="search"
		placeholder="Jméno, číslo objednávky, město, číslo zásilky…"
		bind:value={q}
		oninput={typed}
		onkeydown={(e) => e.key === 'Enter' && parcelGuess(q) && track(q)}
	/>
	{#if trackMsg}<div class="rounded-lg bg-gray-900 px-3 py-2 text-sm text-amber-200">{trackMsg}</div>{/if}
	{#if refreshErr}<div class="rounded-lg bg-red-950 px-3 py-1.5 text-xs text-red-300">⚠ {refreshErr}</div>{/if}

	<div class="flex flex-wrap gap-1.5">
		{#each ORDER.filter((s) => counts[s]) as s (s)}
			<button
				class="rounded-xl px-3 py-2 text-sm font-black {only === s ? `${STAGES[s].tone} ring-2 ring-white` : only ? 'bg-gray-800 text-gray-400' : STAGES[s].tone}"
				onclick={() => (only = only === s ? null : s)}>{STAGES[s].icon} {STAGES[s].label} <span class="opacity-80">{counts[s]}</span></button
			>
		{/each}
	</div>
	<div class="text-[11px] text-gray-500">
		{q.trim() ? `Nalezeno ${total}` : `Na cestě / nevyřízeno: ${total}`}{refreshing ? ' · ptám se GLS a Zásilkovny…' : ''} · pípnutím štítku najdeš zásilku
	</div>

	<div class="flex flex-1 flex-col gap-1.5 overflow-auto">
		{#each shown as d (d.key)}
			{@const s = STAGES[d.stage]}
			<button
				class="flex items-center gap-3 rounded-xl bg-gray-900 p-3 text-left active:bg-gray-800"
				onclick={() => (open = d.orderNumber ? { order: d.orderNumber } : { parcel: d.parcels[0]?.id })}
			>
				<span class="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-2xl {s.tone}">{s.icon}</span>
				<div class="min-w-0 flex-1">
					<div class="flex items-baseline gap-2">
						<span class="truncate text-base font-black">{d.name || '—'}</span>
						<span class="ml-auto shrink-0 text-xs text-gray-500">{day(d.date)}</span>
					</div>
					<div class="truncate text-xs text-gray-400">
						<span class="font-mono font-bold text-gray-300">{d.orderNumber || d.parcels[0]?.number}</span> · {d.carrier}{d.city ? ` · ${d.city}` : ''}
					</div>
					<div class="truncate text-sm font-bold {d.stage === 'problem' || d.stage === 'returned' ? 'text-red-300' : d.stage === 'pickup' ? 'text-amber-300' : 'text-sky-200'}">
						{s.label}{d.parcels[0]?.statusText && d.parcels[0].statusText !== s.label ? ` – ${d.parcels[0].statusText}` : ''}
					</div>
				</div>
			</button>
		{:else}
			<div class="py-10 text-center text-gray-500">{q.trim() ? 'Nic nenalezeno' : 'Nic není na cestě'}</div>
		{/each}
	</div>
</div>

{#if open}
	<DeliveryDetail
		order={open.order}
		parcel={open.parcel}
		onclose={() => {
			open = null;
			fetchList();
		}}
	/>
{/if}
