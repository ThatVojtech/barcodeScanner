<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { useBarcodeScanner } from '$lib/scanner.svelte';
	import { ok, error } from '$lib/feedback.svelte';
	import {
		POS_ACTIONS,
		posKeybinds,
		setPosKeybind,
		resetPosKeybinds,
		type PosAction
	} from '$lib/keybinds.svelte';

	let { data } = $props();
	let running = $state('');

	type DiffItem = { code: string; name: string; isNew: boolean; changes: string[] };
	let pullPreviewDiffs = $state<DiffItem[] | null>(null);
	let lastPushChanges = $state<{ code: string; name: string; oldEan: string | null; newEan: string }[] | null>(null);
	let lastPosSynced = $state<{ id: number; orderNumber: string; totalWithVat: number }[] | null>(null);
	let lastPrijemkySynced = $state<{ id: number; partnerName: string; docNumber: string; totalPcs: number }[] | null>(null);
	let lastPickedSynced = $state<{ orderNumber: string; producedId: string }[] | null>(null);
	let lastPullMessage = $state('');

	// Hidden global settings (5 taps on "Synchronizace" header)
	let secretTaps = 0;
	let tapTimer: ReturnType<typeof setTimeout>;
	let showHiddenSettings = $state(false);
	let listeningForAction = $state<PosAction | null>(null);

	const totalPendingToPohoda = $derived(
		data.pendingToPohoda.barcodes.length +
			data.pendingToPohoda.posSales.length +
			(data.pendingToPohoda.prijemky?.length ?? 0) +
			(data.pendingToPohoda.pickedOrders?.length ?? 0)
	);

	function onHeaderTap() {
		clearTimeout(tapTimer);
		secretTaps++;
		if (secretTaps >= 5) {
			secretTaps = 0;
			showHiddenSettings = true;
			ok();
		} else {
			tapTimer = setTimeout(() => (secretTaps = 0), 1200);
		}
	}

	async function pushToPohoda() {
		if (running) return;
		running = 'push';
		lastPushChanges = null;
		lastPosSynced = null;
		lastPrijemkySynced = null;
		lastPickedSynced = null;
		try {
			const r = await (await fetch('/api/pohoda/push', { method: 'POST' })).json();
			if (r.ok) {
				lastPushChanges = r.changes ?? [];
				lastPosSynced = r.posSynced ?? [];
				lastPrijemkySynced = r.prijemkySynced ?? [];
				lastPickedSynced = r.pickedSynced ?? [];
				ok();
				await invalidateAll();
			} else error(r.error);
		} catch (e) {
			error((e as Error).message);
		} finally {
			running = '';
		}
	}

	async function checkPullPreview() {
		if (running) return;
		running = 'pull-preview';
		pullPreviewDiffs = null;
		lastPullMessage = '';
		try {
			const r = await (await fetch('/api/pohoda/pull-preview', { method: 'POST' })).json();
			if (r.ok) {
				pullPreviewDiffs = r.diffs ?? [];
				ok();
			} else error(r.error);
		} catch (e) {
			error((e as Error).message);
		} finally {
			running = '';
		}
	}

	async function confirmPullStock() {
		if (running) return;
		running = 'sync-stock';
		try {
			const r = await (await fetch('/api/pohoda/sync-stock', { method: 'POST' })).json();
			if (r.ok) {
				const count = r.diffs?.length ?? 0;
				pullPreviewDiffs = r.diffs ?? [];
				lastPullMessage = `Uloženo (${r.upserted} karet, ${count} změn, +${r.newBarcodes} EANů za ${(r.ms / 1000).toFixed(1)} s)`;
				ok();
				await invalidateAll();
			} else error(r.error);
		} catch (e) {
			error((e as Error).message);
		} finally {
			running = '';
		}
	}

	async function syncOrders() {
		if (running) return;
		running = 'sync-orders';
		try {
			const r = await (await fetch('/api/pohoda/sync-orders', { method: 'POST' })).json();
			if (r.ok) {
				lastPullMessage = `Objednávky staženy: ${r.imported} otevřených (${r.importedOrders?.length ?? 0} nových)`;
				ok();
				await invalidateAll();
			} else error(r.error);
		} catch (e) {
			error((e as Error).message);
		} finally {
			running = '';
		}
	}

	function handleKeybindCapture(e: KeyboardEvent) {
		if (!listeningForAction) return;
		if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
		e.preventDefault();
		e.stopPropagation();
		if (e.key === 'Escape') {
			listeningForAction = null;
			return;
		}
		setPosKeybind(listeningForAction, e.key);
		listeningForAction = null;
		ok();
	}

	useBarcodeScanner({
		onScan: () => {},
		enabled: () => !showHiddenSettings,
		onKey: (k) => {
			if (k === '1' && totalPendingToPohoda > 0) pushToPohoda();
			else if (k === '2') checkPullPreview();
			else if (k === '3') syncOrders();
			else if (k === '0') goto('/');
		}
	});
</script>

<svelte:window onkeydown={listeningForAction ? handleKeybindCapture : undefined} />

<div class="flex flex-1 flex-col gap-2 p-2">
	<div class="flex items-center gap-2">
		<a href="/" class="btn bg-gray-800 px-3 py-1.5">←</a>
		<!-- 5 taps on title opens hidden keybinds settings -->
		<!-- svelte-ignore a11y_click_events_have_key_events -->
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<h1 class="flex-1 text-lg font-black select-none" onclick={onHeaderTap}>Synchronizace</h1>
	</div>

	<div class="rounded-lg bg-gray-900 p-2 text-xs text-gray-300">
		Produkty: <b>{data.products}</b> · EANy: <b>{data.barcodes}</b> · Čekající obj.: <b>{data.pendingOrders}</b><br />
		Poslední sync: {data.lastStockSync ? new Date(data.lastStockSync).toLocaleString('cs') : '—'}
	</div>

	<!-- SECTION 1: Device -> Pohoda (Queue) -->
	<div class="rounded-xl border border-amber-500/40 bg-gray-900 p-2.5">
		<div class="flex items-center justify-between">
			<div class="text-sm font-black text-amber-400">
				Fronta Zařízení → Pohoda ({totalPendingToPohoda})
			</div>
		</div>

		{#if totalPendingToPohoda > 0}
			<div class="mt-1.5 text-xs font-bold text-gray-300">Změny do Pohody:</div>
			<div class="mt-1 flex max-h-48 flex-col gap-1.5 overflow-auto">
				{#each data.pendingToPohoda.barcodes as b}
					<div class="rounded-lg bg-gray-950 p-2 text-xs">
						<div class="font-bold text-white">{b.code} – {b.name}</div>
						{#if b.oldEan}
							<div class="text-gray-400">Původní: <span class="font-mono line-through">{b.oldEan}</span></div>
						{/if}
						<div class="font-bold {b.barcode ? 'text-emerald-400' : 'text-red-400'}">
							Nové: <span class="font-mono">{b.barcode || '(EAN odstraněn)'}</span>
						</div>
					</div>
				{/each}

				{#each data.pendingToPohoda.posSales as s}
					<div class="rounded-lg bg-gray-950 p-2 text-xs">
						<div class="font-bold text-white">
							Pokladna #{s.id} ({s.paymentMethod === 'cash' ? 'Hotově' : 'QR'}) – {Math.round(s.totalWithVat)} Kč
						</div>
						<div class="text-gray-400">
							{s.items.map((i) => `${i.qty}× ${i.code}`).join(', ')}
						</div>
					</div>
				{/each}

				{#each data.pendingToPohoda.prijemky ?? [] as pr}
					<div class="rounded-lg bg-gray-950 p-2 text-xs">
						<div class="font-bold text-amber-300">
							Příjemka #{pr.id} – {pr.partnerName} ({pr.totalPcs} ks)
						</div>
						<div class="text-gray-400">
							{pr.items.map((i) => `${i.qty}× ${i.code}`).join(', ')}
						</div>
					</div>
				{/each}

				{#each data.pendingToPohoda.pickedOrders ?? [] as po}
					<div class="rounded-lg bg-gray-950 p-2 text-xs">
						<div class="font-bold text-emerald-300">
							Vychystaná obj. {po.orderNumber} – {po.customerName} ({po.totalPcs} ks)
						</div>
						<div class="text-gray-400">
							Změní poznámku na <span class="font-mono text-emerald-400">stav=Vyřizena</span> + vytvoří Výdejku
						</div>
						{#if po.swappedDesc?.length}
							<div class="text-amber-300">🔄 Záměna: {po.swappedDesc.join(', ')}</div>
						{/if}
						{#if po.removedDesc?.length}
							<div class="text-red-400">🗑 Vyřazeno: {po.removedDesc.join(', ')}</div>
						{/if}
					</div>
				{/each}
			</div>

			<button
				class="btn mt-2 w-full bg-amber-500 py-2.5 text-sm font-black text-black"
				disabled={!!running}
				onclick={pushToPohoda}
			>
				[1] {running === 'push' ? 'Zapisuji do Pohody…' : `Zapsat frontu do Pohody (${totalPendingToPohoda})`}
			</button>
		{:else}
			<div class="mt-1 text-xs text-gray-500">Fronta je prázdná – vše je v Pohodě.</div>
		{/if}

		{#if (lastPushChanges && lastPushChanges.length > 0) || (lastPosSynced && lastPosSynced.length > 0) || (lastPrijemkySynced && lastPrijemkySynced.length > 0) || (lastPickedSynced && lastPickedSynced.length > 0)}
			<div class="mt-2 rounded-lg bg-emerald-950/80 p-2 text-xs text-emerald-300">
				<div class="font-black">✔ Zapsáno do Pohody:</div>
				{#each lastPushChanges ?? [] as c}
					<div class="mt-0.5">
						<b>{c.code}</b> – {c.name}<br />
						Nové: <span class="font-mono font-bold">{c.newEan}</span>
					</div>
				{/each}
				{#each lastPosSynced ?? [] as ps}
					<div class="mt-0.5">
						<b>Pokladna #{ps.id}</b> → Objednávka <b>{ps.orderNumber}</b> ({Math.round(ps.totalWithVat)} Kč)
					</div>
				{/each}
				{#each lastPrijemkySynced ?? [] as pr}
					<div class="mt-0.5">
						<b>Příjemka ({pr.partnerName})</b> → Doklad <b>{pr.docNumber}</b> ({pr.totalPcs} ks)
					</div>
				{/each}
				{#each lastPickedSynced ?? [] as po}
					<div class="mt-0.5">
						<b>Objednávka {po.orderNumber}</b> → <span class="font-mono">stav=Vyřizena</span> + Výdejka ID <b>{po.producedId || 'OK'}</b>
					</div>
				{/each}
			</div>
		{/if}
	</div>

	<!-- SECTION 2: Pohoda -> Device -->
	<div class="rounded-xl border border-purple-500/40 bg-gray-900 p-2.5">
		<div class="text-sm font-black text-purple-300">Pohoda → Zařízení</div>

		<div class="mt-2 grid grid-cols-2 gap-1.5">
			<button
				class="btn bg-purple-800 py-2.5 text-xs font-black"
				disabled={!!running}
				onclick={checkPullPreview}
			>
				[2] {running === 'pull-preview' ? 'Kontroluji…' : 'Náhled změn skladu'}
			</button>
			<button
				class="btn bg-purple-600 py-2.5 text-xs font-black"
				disabled={!!running}
				onclick={confirmPullStock}
			>
				{running === 'sync-stock' ? 'Stahuji…' : 'Stáhnout zásoby hned'}
			</button>
		</div>

		{#if pullPreviewDiffs !== null}
			<div class="mt-2 rounded-lg bg-gray-950 p-2 text-xs">
				{#if pullPreviewDiffs.length === 0}
					<div class="text-gray-400">Žádné rozdíly v zásobách oproti Pohodě.</div>
				{:else}
					<div class="mb-1 font-bold text-purple-300">
						Změny z Pohody ({pullPreviewDiffs.length}):
					</div>
					<div class="flex max-h-48 flex-col gap-1.5 overflow-auto">
						{#each pullPreviewDiffs as d}
							<div class="border-b border-gray-800 pb-1">
								<div class="font-bold text-white">{d.code} – {d.name}</div>
								{#each d.changes as ch}
									<div class="text-emerald-400">Nové: {ch}</div>
								{/each}
							</div>
						{/each}
					</div>
					<button
						class="btn mt-2 w-full bg-emerald-600 py-2 text-xs font-black"
						disabled={!!running}
						onclick={confirmPullStock}
					>
						✔ Potvrdit a uložit do zařízení
					</button>
				{/if}
			</div>
		{/if}

		<button
			class="btn mt-2 w-full bg-indigo-700 py-2.5 text-xs font-black"
			disabled={!!running}
			onclick={syncOrders}
		>
			[3] {running === 'sync-orders' ? 'Stahuji objednávky…' : 'Stáhnout otevřené objednávky'}
		</button>

		{#if lastPullMessage}
			<div class="mt-2 rounded bg-emerald-950/80 p-2 text-xs font-bold text-emerald-300">
				✔ {lastPullMessage}
			</div>
		{/if}
	</div>
</div>

<!-- Hidden Global Keybindings Settings Modal (opened by 5 taps on "Synchronizace" header) -->
{#if showHiddenSettings}
	<div class="fixed inset-0 z-50 flex flex-col bg-gray-950 p-2.5">
		<div class="flex items-center justify-between border-b border-gray-800 pb-2">
			<div>
				<div class="text-base font-black">⚙ Skryté nastavení kláves</div>
				<div class="text-[11px] text-gray-400">Klikni na akci a zmáčkni fyzickou klávesu na čtečce</div>
			</div>
			<button
				class="rounded-lg bg-gray-800 px-2.5 py-1 text-sm font-bold"
				onclick={() => {
					listeningForAction = null;
					showHiddenSettings = false;
				}}
			>
				✕
			</button>
		</div>

		<div class="mt-2 flex flex-1 flex-col gap-1 overflow-auto">
			{#each POS_ACTIONS as act}
				{@const isListening = listeningForAction === act.id}
				{@const bound = posKeybinds.map[act.id]}
				<button
					type="button"
					class="flex items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs {isListening
						? 'bg-blue-700 text-white ring-2 ring-blue-300'
						: 'bg-gray-900 text-gray-200'}"
					onclick={() => (listeningForAction = isListening ? null : act.id)}
				>
					<span class="font-semibold">{act.label}</span>
					<span class="rounded bg-black/50 px-2 py-0.5 font-mono text-xs font-black">
						{isListening ? 'Stiskni klávesu…' : bound || '—'}
					</span>
				</button>
			{/each}
		</div>

		<div class="mt-2 flex gap-2 border-t border-gray-800 pt-2">
			<button
				type="button"
				class="flex-1 rounded-lg bg-gray-800 py-2 text-xs font-bold text-gray-300"
				onclick={() => {
					resetPosKeybinds();
					listeningForAction = null;
				}}
			>
				Výchozí klávesy
			</button>
			<button
				type="button"
				class="flex-1 rounded-lg bg-blue-600 py-2 text-xs font-black text-white"
				onclick={() => {
					listeningForAction = null;
					showHiddenSettings = false;
				}}
			>
				Uložit a zavřít
			</button>
		</div>
	</div>
{/if}
