<script lang="ts">
	import { deliveryOf } from '$lib/orderExtras';
	import { payState } from '$lib/payState';
	import CustomerContact from '$lib/components/CustomerContact.svelte';
	let contactOrderId = $state<number | null>(null);
	import { goto, invalidateAll } from '$app/navigation';
	import { useBarcodeScanner } from '$lib/scanner.svelte';
	import { error, ok } from '$lib/feedback.svelte';

	let { data } = $props();
	let syncing = $state(false);
	let tab = $state<'b2b' | 'b2c'>('b2b');
	let search = $state('');
	let onlyPaidOrCod = $state(false);

	// Priority score for sorting: scanned but not finished (-1) -> Nevyřízená (0) -> Rozpracováno / Vyřizuje se (1)
	// -> finished, výdejka waiting in the queue (2)
	const needsFinish = (o: (typeof data.orders)[number]) => o.status === 'PICKED' && !o.completedAt;
	function sortRank(o: (typeof data.orders)[number]): number {
		if (o.status === 'SYNCED_TO_POHODA') return 3;
		if (needsFinish(o)) return -1;
		if (o.status === 'PICKED') return 2;
		if (o.status === 'PICKING' || o.shoptetStatus === 'Vyřizuje se') return 1;
		return 0;
	}

	// B2B = fitprosport (6-digit numbers), B2C = fit-house (8 digits) – set by the server when pulling orders
	const b2bOrders = $derived(data.orders.filter((o) => o.isB2b));
	const b2cOrders = $derived(data.orders.filter((o) => !o.isB2b));

	const visibleOrders = $derived.by(() => {
		const q = search.trim().toLowerCase();
		// while searching, finished orders (both B2B and B2C) are shown too – at the end
		const base = [...(tab === 'b2b' ? b2bOrders : b2cOrders), ...(q ? data.done : [])];
		return base
			.filter((o) => {
				if (onlyPaidOrCod && !payState(o).ready) return false;
				if (!q) return true;
				return (
					o.orderNumber.toLowerCase().includes(q) ||
					o.customerName.toLowerCase().includes(q) ||
					(o.customerIco || '').toLowerCase().includes(q)
				);
			})
			.sort((a, b) => {
				const r = sortRank(a) - sortRank(b);
				if (r !== 0) return r;
				return b.id - a.id;
			});
	});

	// the list reloads by itself every minute (the server pulls Pohoda every few minutes)
	$effect(() => {
		const t = setInterval(() => {
			if (!syncing && contactOrderId === null && document.visibilityState === 'visible') invalidateAll();
		}, 60_000);
		return () => clearInterval(t);
	});
	const syncTime = $derived(
		data.lastSync ? new Date(data.lastSync.at).toLocaleTimeString('cs-CZ', { timeZone: 'Europe/Prague', hour: '2-digit', minute: '2-digit' }) : null
	);

	async function sync() {
		syncing = true;
		try {
			const r = await (await fetch('/api/pohoda/sync-orders', { method: 'POST' })).json();
			if (r.ok) {
				ok();
				invalidateAll();
			} else error(r.error);
		} catch (e) {
			error('Chyba spojení: ' + (e as Error).message);
		} finally {
			syncing = false;
		}
	}

	useBarcodeScanner({
		onScan: (code) => {
			const c = code.trim();
			const match = data.orders.find((o) => o.orderNumber === c) ?? data.done.find((o) => o.orderNumber === c);
			if (match) goto(`/picking/${match.id}`);
			else if (/^\d{6}(\d{2})?$/.test(c)) error(`Objednávka ${c} není mezi otevřenými – už je vyřízená, nebo ještě nedorazila z Pohody (zkus ⟳ Pohoda)`);
			else error('Tohle není číslo objednávky – vyber objednávku ze seznamu');
		},
		enabled: () => contactOrderId === null,
		onKey: (k) => {
			if (k === '1') tab = 'b2b';
			else if (k === '2') tab = 'b2c';
			else if (k === '3') goto('/tisk-objednavek');
			else if (k === '0') goto('/');
		}
	});
</script>

<div class="flex h-[calc(100dvh-var(--top-bar,0px))] flex-col bg-black">
	<!-- Top header + B2B / B2C switch -->
	<div class="flex flex-col gap-1.5 border-b border-gray-800 bg-gray-950 p-2">
		<div class="flex items-center gap-2">
			<a href="/" class="rounded-lg bg-gray-800 px-4 py-2.5 text-lg font-black">←</a>
			<div class="min-w-0 flex-1">
				<h1 class="text-base leading-tight font-black">Vychystávání</h1>
				<div class="truncate text-[10px] {data.lastSync && !data.lastSync.ok ? 'font-bold text-red-300' : 'text-gray-500'}">
					{#if !data.lastSync}stahuje se samo každých {data.syncMinutes} min
					{:else if data.lastSync.ok}🔄 staženo {syncTime} · samo každých {data.syncMinutes} min
					{:else}⚠ {syncTime} Pohoda neodpověděla – zkus ⟳{/if}
				</div>
			</div>
			<a href="/tisk-objednavek" class="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-sm font-bold {data.toPrint ? 'bg-emerald-700' : 'bg-gray-800'}" title="Tisk objednávek (klávesa 3)"
				><span class="rounded bg-black/40 px-1.5 text-xs">3</span>🖨 Tisk{data.toPrint ? ` ${data.toPrint}` : ''}</a
			>
			<button class="rounded-lg bg-purple-700 px-3 py-2 text-sm font-bold" disabled={syncing} onclick={sync}>
				{syncing ? '…' : '⟳ Pohoda'}
			</button>
		</div>

		<!-- B2B (Velkoobchod - podle IČO) vs B2C (Maloobchod) -->
		<div class="grid grid-cols-2 gap-1.5">
			<button
				type="button"
				class="flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-black transition {tab === 'b2b'
					? 'bg-blue-600 text-white ring-1 ring-blue-300'
					: 'bg-gray-900 text-gray-400'}"
				onclick={() => (tab = 'b2b')}
			>
				<span>🏢 B2B fitprosport</span>
				<span class="rounded bg-black/40 px-1.5 py-0.5 text-[10px]">{b2bOrders.length}</span>
			</button>
			<button
				type="button"
				class="flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-black transition {tab === 'b2c'
					? 'bg-emerald-600 text-white ring-1 ring-emerald-300'
					: 'bg-gray-900 text-gray-400'}"
				onclick={() => (tab = 'b2c')}
			>
				<span>🛒 B2C fit-house</span>
				<span class="rounded bg-black/40 px-1.5 py-0.5 text-[10px]">{b2cOrders.length}</span>
			</button>
		</div>

		<!-- Search & filter bar -->
		<div class="flex gap-1.5">
			<input
				class="min-w-0 flex-1 rounded-lg border border-gray-700 bg-gray-900 px-2.5 py-2 text-sm text-white placeholder-gray-500"
				placeholder="Hledat č. obj., jméno, IČO… (i vyřízené)"
				bind:value={search}
			/>
			<button
				type="button"
				class="rounded-lg px-2.5 py-2 text-xs font-bold {onlyPaidOrCod
					? 'bg-emerald-700 text-white'
					: 'bg-gray-900 text-gray-400'}"
				onclick={() => (onlyPaidOrCod = !onlyPaidOrCod)}
			>
				💳 Jen k expedici
			</button>
		</div>
	</div>

	<!-- Orders list -->
	<div class="flex flex-1 flex-col gap-1.5 overflow-auto p-1.5">
		{#each visibleOrders as o (o.id)}
			{@const activeItems = o.items.filter((x) => !x.removed)}
			{@const req = activeItems.reduce((s, x) => s + x.requestedQty, 0)}
			{@const pick = activeItems.reduce((s, x) => s + x.pickedQty, 0)}
			{@const isPicked = o.status === 'PICKED' && !!o.completedAt}
			{@const unfinished = needsFinish(o)}
			{@const isInProgress = o.status === 'PICKING' || o.shoptetStatus === 'Vyřizuje se'}
			{@const pay = payState(o)}
			<div class="flex items-stretch gap-1.5">
			<a
				href="/picking/{o.id}"
				class="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-l-8 px-2.5 py-2 {pay.kind === 'unpaid'
					? 'border-red-600 bg-red-950/40'
					: unfinished
						? 'border-amber-400 bg-amber-950/40'
						: isPicked
						? 'border-emerald-500/60 bg-emerald-950/30'
						: isInProgress
							? 'border-amber-500/50 bg-gray-900'
							: 'border-gray-800 bg-gray-900'} {pay.ready ? 'border-l-emerald-500' : pay.kind === 'unpaid' ? 'border-l-red-600' : 'border-l-amber-500'}"
			>
				<div class="min-w-0 flex-1">
					<div class="flex items-center gap-1.5">
						<span class="text-sm font-black text-white">{o.orderNumber}</span>
						{#if o.customerIco}
							<span class="rounded bg-blue-950 px-1.5 py-0.5 font-mono text-[10px] font-bold text-blue-300">
								IČO {o.customerIco}
							</span>
						{/if}
						{#if o.orderDate}
							<span class="text-[10px] text-gray-500">{o.orderDate.slice(5)}</span>
						{/if}
					</div>
					<div class="truncate text-xs font-semibold text-gray-300">{o.customerName}</div>

					<!-- Status & Payment badges from Shoptet intNote / Pohoda -->
					<div class="mt-1 flex flex-wrap items-center gap-1 text-[10px]">
						{#if o.status === 'SYNCED_TO_POHODA'}
							<span class="rounded bg-gray-700 px-1.5 py-0.5 font-bold text-gray-200">
								✔ Vyřízená – výdejka v Pohodě
							</span>
						{:else if unfinished}
							<span class="rounded bg-amber-500 px-1.5 py-0.5 text-[11px] font-black text-black">
								✋ Napípáno – otevři a stiskni Dokončit
							</span>
						{:else if isPicked}
							<span class="rounded bg-emerald-600/30 px-1.5 py-0.5 font-bold text-emerald-300">
								✔ Dokončeno – výdejka čeká ve frontě
							</span>
						{:else if o.status === 'PICKING'}
							<span class="rounded bg-amber-500/30 px-1.5 py-0.5 font-bold text-amber-300">
								Rozpracováno na čtečce
							</span>
						{:else if o.shoptetStatus === 'Vyřizuje se'}
							<span class="rounded bg-amber-500/20 px-1.5 py-0.5 font-bold text-amber-300">
								Vyřizuje se
							</span>
						{:else}
							<span class="rounded bg-rose-500/20 px-1.5 py-0.5 font-bold text-rose-300">
								Nevyřízená
							</span>
						{/if}

						<span class="rounded px-1.5 py-0.5 text-[11px] font-black {pay.tone}">{pay.icon} {pay.label}</span>
						{#if o.paymentType}
							<span class="text-gray-500">· {o.paymentType}</span>
						{/if}
						{#each deliveryOf(o.extraLines) as l (l.id)}
							<span class="rounded bg-sky-900/70 px-1.5 py-0.5 font-bold text-sky-200">🚚 {l.text}</span>
						{/each}
					</div>
				</div>

				<div class="text-right">
					<div class="text-base font-black text-white">{pick}/{req}</div>
					<div class="text-[10px] text-gray-400">{activeItems.length} pol.</div>
				</div>
			</a>
			<!-- call the customer: QR code for a phone (the scanners have no SIM) -->
			<button
				type="button"
				class="flex w-12 shrink-0 items-center justify-center rounded-xl border border-gray-800 bg-gray-900 text-2xl active:bg-sky-900"
				title="Zavolat zákazníkovi"
				onclick={() => (contactOrderId = o.id)}>📞</button
			>
			</div>
		{:else}
			<div class="p-6 text-center text-xs text-gray-500">
				Žádné objednávky v této kategorii.
				{#if !search.trim()}<div class="mt-1">Vyřízenou objednávku najdeš vyhledáním (číslo nebo jméno) nebo pípnutím.</div>{/if}
			</div>
		{/each}
	</div>
</div>

{#if contactOrderId !== null}
	<CustomerContact orderId={contactOrderId} onclose={() => (contactOrderId = null)} />
{/if}
