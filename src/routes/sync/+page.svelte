<script lang="ts">
	import { extraIcon, extraPrice } from '$lib/orderExtras';
	import OrderPrices from '$lib/components/OrderPrices.svelte';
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
	/** order whose prices are being edited (💰 Upravit ceny) */
	let pricesFor = $state<number | null>(null);
	const kc = (n: number) => n.toLocaleString('cs-CZ', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

	type DiffItem = { code: string; name: string; isNew: boolean; changes: string[] };
	let pullPreviewDiffs = $state<DiffItem[] | null>(null);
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

	// Two-tap confirmation for anything that creates documents in Pohoda
	let armed = $state('');
	let armTimer: ReturnType<typeof setTimeout>;
	function confirmTap(key: string) {
		if (armed === key) {
			armed = '';
			return true;
		}
		armed = key;
		clearTimeout(armTimer);
		armTimer = setTimeout(() => (armed = ''), 4000);
		return false;
	}

	const PAY: Record<string, string> = { cash: 'Hotově', card: 'Kartou', qr: 'QR' };
	type PushResult = { text: string; ok: boolean };
	let pushResults = $state<PushResult[]>([]);

	async function push(kind: string, ids?: number[], force = false, key = kind) {
		if (running) return;
		if (!confirmTap(key + (ids?.join(',') ?? ''))) return;
		running = key;
		pushResults = [];
		try {
			const r = await (
				await fetch('/api/pohoda/push', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ kind, ids, force })
				})
			).json();
			if (!r.ok) {
				error(r.error);
				return;
			}
			const out: PushResult[] = [];
			for (const c of r.changes ?? []) out.push({ ok: true, text: `EAN ${c.code}: ${c.newEan}` });
			for (const f of r.failed ?? []) out.push({ ok: false, text: `EAN ${f.code} (${f.barcode}): ${f.error}` });
			if (kind === 'order-reopen') out.push({ ok: true, text: 'Objednávka je zpátky ve vychystávání' });
			if (kind === 'prijemka-reopen') out.push({ ok: true, text: 'Příjemka je zpátky mezi rozpracovanými – oprav ji na stránce Příjem' });
			for (const x of r.results ?? []) {
				if (kind === 'orders' || kind === 'order-done') {
					const o = data.pendingToPohoda.pickedOrders.find((p) => p.id === x.id);
					out.push({
						ok: x.ok && !x.warnings?.length,
						text: x.ok
							? `Obj. ${o?.orderNumber ?? x.id} → výdejka ${x.vydejka || 'OK'}${x.warnings?.length ? ' ⚠ ' + x.warnings.join('; ') : ''}`
							: `Obj. ${o?.orderNumber ?? x.id}: ${x.error}`
					});
				} else if (kind === 'pos') {
					out.push({ ok: x.ok, text: x.ok ? `Pokladna #${x.id} → obj. ${x.orderNumber}, výdejka ${x.vydejkaNumber}` : `Pokladna #${x.id}: ${x.error}` });
				} else if (kind === 'prijemky') {
					out.push({ ok: x.ok, text: x.ok ? `Příjemka #${x.id} → ${x.docNumber}` : `Příjemka #${x.id}: ${x.error}` });
				}
			}
			pushResults = out;
			if (out.every((o) => o.ok)) ok();
			else error('Něco se nepovedlo – viz výsledek');
			await invalidateAll();
		} catch (e) {
			error((e as Error).message);
		} finally {
			running = '';
		}
	}

	/** ✕ in the queue: the EAN is deleted from the scanner (it was never written to Pohoda) */
	async function removeEan(b: { id: number; barcode: string; code: string }) {
		if (running) return;
		if (!confirmTap('eandel' + b.id)) return;
		running = 'eandel' + b.id;
		pushResults = [];
		try {
			const r = await (await fetch(`/api/barcodes/${encodeURIComponent(b.barcode)}`, { method: 'DELETE' })).json();
			if (!r.ok) {
				error(r.error);
				return;
			}
			pushResults = [{ ok: true, text: `EAN ${b.barcode} smazán (${b.code})` }];
			ok();
			await invalidateAll();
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

	// Price list cache (e-shop feed + images + B2B): runs in the background on the server, poll until done
	// live status while a run is in progress; otherwise whatever the page load returned
	let catalogLive = $state<typeof data.catalog | null>(null);
	const catalog = $derived(catalogLive ?? data.catalog);
	let catalogPoll: ReturnType<typeof setInterval> | undefined;
	function pollCatalog() {
		clearInterval(catalogPoll);
		catalogPoll = setInterval(async () => {
			try {
				const r = await (await fetch('/api/catalog')).json();
				if (r.ok) catalogLive = r.status;
				if (!r.status?.running) {
					clearInterval(catalogPoll);
					await invalidateAll();
					catalogLive = null;
				}
			} catch {}
		}, 5000);
	}
	async function startCatalog() {
		if (catalog.running) return;
		try {
			const r = await (await fetch('/api/catalog', { method: 'POST' })).json();
			if (!r.ok) return error(r.error);
			catalogLive = { ...catalog, running: true };
			ok();
			pollCatalog();
		} catch (e) {
			error((e as Error).message);
		}
	}
	$effect(() => {
		if (data.catalog.running) pollCatalog();
		return () => clearInterval(catalogPoll);
	});
	const when = (iso?: string) =>
		iso ? new Date(iso).toLocaleString('cs', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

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
			if (k === '2') checkPullPreview();
			else if (k === '3') syncOrders();
			else if (k === '0') goto('/');
		}
	});
</script>

<svelte:window onkeydown={listeningForAction ? handleKeybindCapture : undefined} />

{#if pricesFor !== null}
	<OrderPrices
		orderId={pricesFor}
		onclose={(saved) => {
			pricesFor = null;
			if (saved) invalidateAll();
		}}
	/>
{/if}

<div class="flex flex-1 flex-col gap-2 p-2">
	<div class="flex items-center gap-2">
		<a href="/" class="rounded-lg bg-gray-800 px-4 py-2.5 text-lg font-black">←</a>
		<!-- 5 taps on title opens hidden keybinds settings -->
		<!-- svelte-ignore a11y_click_events_have_key_events -->
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<h1 class="flex-1 text-lg font-black select-none" onclick={onHeaderTap}>Synchronizace</h1>
		<a href="/faktury" class="btn bg-indigo-600 px-3 py-1.5 text-xs font-black">🧾 Faktury z výdejek</a>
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

		<div class="mt-0.5 text-[11px] text-gray-400">Nic se neodešle samo – každé tlačítko je potřeba ťuknout dvakrát.</div>

		{#if pushResults.length}
			<div class="mt-2 flex flex-col gap-0.5 rounded-lg bg-gray-950 p-2 text-xs">
				{#each pushResults as pr}
					<div class={pr.ok ? 'text-emerald-300' : 'text-red-300'}>{pr.ok ? '✔' : '✖'} {pr.text}</div>
				{/each}
			</div>
		{/if}

		{#if data.pendingToPohoda.pickedOrders.length}
			<div class="mt-2 text-xs font-black text-emerald-300">Výdejky k vychystaným objednávkám</div>
			<div class="mt-1 flex flex-col gap-1.5">
				{#each data.pendingToPohoda.pickedOrders as po (po.id)}
					{@const key = 'orders' + po.id}
					<div class="rounded-lg bg-gray-950 p-2 text-xs">
						<div class="font-bold text-white">
							{po.orderNumber} – {po.customerName}
							<span class="font-normal text-gray-400">({po.totalPcs} ks{po.pickedBy ? `, ${po.pickedBy}` : ''})</span>
						</div>
						<div class="mt-1 text-[11px] text-gray-400">Výdejka vydá:</div>
						{#each po.lines as l}
							<div class={l.kind === 'swap' ? 'text-amber-300' : l.qty < l.orderedQty ? 'text-amber-200' : 'text-gray-200'}>
								<span class="font-mono">{l.qty}{l.qty < l.orderedQty ? `/${l.orderedQty}` : ''} ks</span>
								{l.code} – {l.name}{l.kind === 'swap' ? ` (záměna za ${l.originalCode})` : ''}
								{#if l.priceOverride != null}
									<span class="font-bold whitespace-nowrap text-amber-300">
										· {#if l.priceVat != null}<span class="text-gray-500 line-through">{kc(l.priceVat)}</span>{/if} {kc(l.priceOverride)} Kč/ks</span
									>
								{:else if l.priceVat != null}
									<span class="whitespace-nowrap text-gray-500">· {kc(l.priceVat)} Kč/ks</span>
								{/if}
							</div>
						{/each}
						{#each po.extras as l (l.id)}
							<div class="text-sky-200"><span class="font-mono">{l.qty} ×</span> {extraIcon(l)} {l.text}{extraPrice(l)}</div>
						{/each}
						{#each po.removed as r}<div class="text-red-400">Nevydá (vyřazeno): {r}</div>{/each}
						{#each po.notPicked as r}<div class="text-red-400">Nevydá (nenapípáno): {r}</div>{/each}
						{#each po.warnings as w}<div class="mt-0.5 font-bold text-amber-400">⚠ {w}</div>{/each}
						<div class="mt-0.5 text-[11px] text-gray-500">Objednávka v Pohodě zůstane, jen se označí jako vyřízená.</div>
						{#if po.lines.some((l) => l.priceOverride != null)}
							<div class="mt-1 rounded bg-amber-950/60 px-2 py-1 font-bold text-amber-300">
								💰 Ceny na míru: {po.lines.filter((l) => l.priceOverride != null).length} z {po.lines.length} – výdejka je použije
							</div>
						{/if}
						<button
							class="btn mt-1.5 w-full py-2 text-xs font-black bg-amber-700"
							disabled={!!running}
							onclick={() => (pricesFor = po.id)}
						>
							💰 Upravit ceny (na míru / nákupka)
						</button>
						<button
							class="btn mt-1.5 w-full py-2 text-xs font-black {armed === key + po.id ? 'bg-red-600' : 'bg-emerald-700'}"
							disabled={!!running}
							onclick={() => push('orders', [po.id], false, 'orders' + po.id)}
						>
							{running === 'orders' + po.id ? 'Vytvářím výdejku…' : armed === key + po.id ? 'Opravdu? Ťukni znovu' : 'Vytvořit výdejku v Pohodě'}
						</button>
						<button
							class="btn mt-1 w-full py-1.5 text-xs font-black {armed === 'oreopen' + po.id ? 'bg-red-600' : 'bg-gray-700'}"
							disabled={!!running}
							onclick={() => push('order-reopen', [po.id], false, 'oreopen')}
						>
							{armed === 'oreopen' + po.id ? 'Opravdu? Ťukni znovu' : '↩ Vrátit do vychystávání'}
						</button>
						<button
							class="btn mt-1 w-full py-1.5 text-xs font-black {armed === 'odone' + po.id ? 'bg-red-600' : 'bg-gray-700'}"
							disabled={!!running}
							onclick={() => push('order-done', [po.id], false, 'odone')}
						>
							{running === 'odone'
								? 'Ověřuji v Pohodě…'
								: armed === 'odone' + po.id
									? 'Opravdu? Ťukni znovu'
									: '✔ Výdejka už je udělaná ručně v Pohodě – ověřit a uzavřít'}
						</button>
					</div>
				{/each}
			</div>
		{/if}

		{#if data.pendingToPohoda.barcodes.length}
			<div class="mt-2 text-xs font-black text-sky-300">EANy na skladové karty</div>
			<div class="mt-1 flex max-h-48 flex-col gap-1.5 overflow-auto">
				{#each data.pendingToPohoda.barcodes as b}
					<div class="relative rounded-lg bg-gray-950 p-2 pr-11 text-xs">
						{#if b.id > 0}
							<button
								type="button"
								class="absolute top-1.5 right-1.5 rounded-lg px-2 py-1 text-xs font-black {armed === 'eandel' + b.id ? 'bg-red-600 text-white' : 'bg-gray-800 text-red-300'}"
								title="Smazat EAN"
								disabled={!!running}
								onclick={() => removeEan(b)}
							>
								{armed === 'eandel' + b.id ? 'Smazat?' : '✕'}
							</button>
						{/if}
						<div class="font-bold text-white">{b.code} – {b.name}</div>
						{#if b.oldEan}
							<div class="text-gray-400">Původní: <span class="font-mono line-through">{b.oldEan}</span></div>
						{/if}
						<div class="font-bold {b.barcode ? 'text-emerald-400' : 'text-red-400'}">
							Nové: <span class="font-mono break-all">{b.barcode || '(EAN odstraněn)'}</span>
						</div>
					</div>
				{/each}
			</div>
			<button
				class="btn mt-1.5 w-full py-2 text-xs font-black {armed === 'eans' ? 'bg-red-600' : 'bg-sky-700'}"
				disabled={!!running}
				onclick={() => push('eans')}
			>
				{running === 'eans' ? 'Zapisuji…' : armed === 'eans' ? 'Opravdu? Ťukni znovu' : `Zapsat EANy do Pohody (${data.pendingToPohoda.barcodes.length})`}
			</button>
		{/if}

		{#if data.pendingToPohoda.posSales.length}
			<div class="mt-2 text-xs font-black text-rose-300">Neodeslané prodeje z pokladny</div>
			<div class="mt-1 flex max-h-48 flex-col gap-1.5 overflow-auto">
				{#each data.pendingToPohoda.posSales as s}
					<div class="rounded-lg bg-gray-950 p-2 text-xs">
						<div class="font-bold text-white">
							Pokladna #{s.id} ({s.paid ? (PAY[s.paymentMethod] ?? s.paymentMethod) : 'NEZAPLACENO'}{s.variableSymbol ? `, VS ${s.variableSymbol}` : ''}) – {Math.round(s.totalWithVat)} Kč
						</div>
						<div class="text-gray-400">{s.items.map((i) => `${i.qty}× ${i.code}`).join(', ')}</div>
						{#if s.orderNumber}<div class="text-gray-400">Objednávka {s.orderNumber} už je v Pohodě, chybí výdejka</div>{/if}
						{#if s.lastError}<div class="text-red-400">Chyba: {s.lastError}</div>{/if}
						{#if !s.paid}
							<div class="mt-0.5 text-amber-300">Rozpracovaný prodej – dokonči ho na pokladně, nebo ho zruš.</div>
							<button
								class="btn mt-1 w-full py-1.5 text-xs font-black {armed === 'poscancel' + s.id ? 'bg-red-600' : 'bg-gray-700'}"
								disabled={!!running}
								onclick={() => push('pos-cancel', [s.id], false, 'poscancel')}
							>
								{armed === 'poscancel' + s.id ? 'Opravdu? Ťukni znovu' : 'Zrušit prodej (smaže objednávku)'}
							</button>
						{/if}
					</div>
				{/each}
			</div>
			<button
				class="btn mt-1.5 w-full py-2 text-xs font-black {armed === 'pos' ? 'bg-red-600' : 'bg-rose-700'}"
				disabled={!!running}
				onclick={() => push('pos')}
			>
				{running === 'pos' ? 'Odesílám…' : armed === 'pos' ? 'Opravdu? Ťukni znovu' : `Odeslat prodeje (${data.pendingToPohoda.posSales.length})`}
			</button>
		{/if}

		{#if data.pendingToPohoda.prijemky.length}
			<div class="mt-2 text-xs font-black text-amber-300">Příjemky</div>
			<div class="mt-1 flex flex-col gap-1.5">
				{#each data.pendingToPohoda.prijemky as pr (pr.id)}
					<div class="rounded-lg bg-gray-950 p-2 text-xs">
						<div class="font-bold text-amber-300">Příjemka #{pr.id} – {pr.partnerName} ({pr.totalPcs} ks)</div>
						{#if pr.currency?.noVat}
							<div class="font-bold text-sky-300">Bez DPH (všechny položky 0 %)</div>
						{/if}
						{#if pr.currency?.foreignSupplier}
							<div class="font-bold text-sky-300">
								🌍 Zahraniční · {pr.currency.currency ?? 'CZK'}{pr.currency.rate ? ` · kurz ${pr.currency.rate.toLocaleString('cs-CZ')} Kč${(pr.currency.rateAmount ?? 1) !== 1 ? ` / ${pr.currency.rateAmount}` : ''}` : ''}
							</div>
						{/if}
						<div class="text-gray-400">{pr.items.map((i) => `${i.qty}× ${i.code}`).join(', ')}</div>
						{#if pr.uncertain}
							<div class="mt-0.5 font-bold text-amber-400">
								⚠ Minulé odeslání skončilo bez odpovědi. Zkontroluj v Pohodě, jestli příjemka nevznikla.
							</div>
						{/if}
						{#if pr.lastError}<div class="text-red-400">Chyba: {pr.lastError}</div>{/if}
						<div class="mt-1.5 flex gap-1.5">
							<button
								class="btn flex-1 py-2 text-xs font-black {armed === 'pri' + pr.id ? 'bg-red-600' : 'bg-amber-600'}"
								disabled={!!running}
								onclick={() => push('prijemky', [pr.id], pr.uncertain, 'pri')}
							>
								{running === 'pri' ? 'Odesílám…' : armed === 'pri' + pr.id ? 'Opravdu? Ťukni znovu' : pr.uncertain ? 'Není v Pohodě – odeslat' : 'Vytvořit příjemku'}
							</button>
							{#if !pr.uncertain}
								<button
									class="btn flex-1 py-2 text-xs font-black {armed === 'preopen' + pr.id ? 'bg-red-600' : 'bg-gray-700'}"
									disabled={!!running}
									onclick={() => push('prijemka-reopen', [pr.id], false, 'preopen')}
								>
									{armed === 'preopen' + pr.id ? 'Opravdu? Ťukni znovu' : '↩ Vrátit k úpravě'}
								</button>
							{/if}
							{#if pr.uncertain}
								<button
									class="btn flex-1 py-2 text-xs font-black {armed === 'drop' + pr.id ? 'bg-red-600' : 'bg-gray-700'}"
									disabled={!!running}
									onclick={() => push('drop-prijemka', [pr.id], false, 'drop')}
								>
									{armed === 'drop' + pr.id ? 'Opravdu? Ťukni znovu' : 'Už je v Pohodě – odebrat'}
								</button>
							{/if}
						</div>
					</div>
				{/each}
			</div>
		{/if}

		{#if totalPendingToPohoda === 0}
			<div class="mt-1 text-xs text-gray-500">Fronta je prázdná – vše je v Pohodě.</div>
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

	<!-- SECTION 3: price list cache (e-shop + B2B) -->
	<div class="rounded-xl border border-emerald-500/40 bg-gray-900 p-2.5">
		<div class="text-sm font-black text-emerald-300">Ceník e-shop + B2B</div>
		<div class="mt-0.5 text-[11px] text-gray-400">
			Stahuje se sám každý den v 6:00 (ceny, obrázky, B2B hladiny a sklad z Pohody). Do Pohody se nic nezapisuje.
		</div>
		<div class="mt-1.5 flex flex-col gap-0.5 rounded-lg bg-gray-950 p-2 text-xs text-gray-300">
			{#if catalog.running}
				<div class="font-bold text-emerald-300">⏳ Stahuji… (trvá několik minut, můžeš odejít)</div>
			{/if}
			<div>Naposledy: <b>{when(catalog.finishedAt)}</b></div>
			{#if catalog.feed}
				<div class={catalog.feed.error ? 'text-red-400' : ''}>
					E-shop: {catalog.feed.error ? `chyba – ${catalog.feed.error}` : `${catalog.feed.items} položek, spárováno ${catalog.feed.paired}`}
				</div>
			{/if}
			{#if catalog.images}
				<div class={catalog.images.failed ? 'text-amber-300' : ''}>
					Obrázky: {catalog.images.total} uloženo na serveru{catalog.images.downloaded ? `, nově ${catalog.images.downloaded}` : ''}{catalog.images.failed ? `, ${catalog.images.failed} se nestáhlo` : ''}
				</div>
			{/if}
			{#if catalog.b2b}
				<div class={catalog.b2b.error ? 'text-red-400' : ''}>
					B2B ceny: {catalog.b2b.ok} produktů{catalog.b2b.failed ? ` (${catalog.b2b.failed} B2B nezná)` : ''}{catalog.b2b.error ? ` – ${catalog.b2b.error}` : ''}
				</div>
			{/if}
			{#if catalog.stock}
				<div class={catalog.stock.error ? 'text-amber-300' : ''}>
					Sklad z Pohody: {catalog.stock.error ? catalog.stock.error : `${catalog.stock.received} karet`}
				</div>
			{/if}
		</div>
		<button class="btn mt-2 w-full bg-emerald-700 py-2.5 text-xs font-black" disabled={catalog.running} onclick={startCatalog}>
			{catalog.running ? 'Stahuji ceník…' : 'Stáhnout ceník a obrázky teď'}
		</button>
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
