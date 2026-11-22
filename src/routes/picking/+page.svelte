<script lang="ts">
	import { deliveryOf } from '$lib/orderExtras';
	import { payState } from '$lib/payState';
	import CustomerContact from '$lib/components/CustomerContact.svelte';
	import Icon from '$lib/ui/Icon.svelte';
	import { PAY_UI } from '$lib/ui/pay';
	import { page } from '$app/state';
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
	type Order = (typeof data.orders)[number];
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

	// "Hotové objednávky" (home → Další → 7, or the row under the list): finished orders of both shops, newest first.
	// E.g. a customer comes to collect an order that was finished earlier and pays by card at the counter.
	const doneView = $derived(page.url.searchParams.get('view') === 'done');
	const fromHome = $derived(page.url.searchParams.get('from') === 'home');
	const backHref = $derived(doneView ? (fromHome ? '/?more=1' : '/picking') : '/');
	/** the detail comes back to the list it was opened from */
	const detailHref = (id: number) => (doneView ? `/picking/${id}?back=${encodeURIComponent(page.url.pathname + page.url.search)}` : `/picking/${id}`);
	const DONE_SHOWN = 80;
	// orders closed outside the scanner have no completedAt – then the day the výdejka reached Pohoda counts
	const finishedDate = (o: Order) => o.completedAt ?? o.syncedAt ?? o.createdAt;
	const finishedAt = (o: Order) => new Date(finishedDate(o)).getTime();
	const doneAll = $derived(
		[...data.done, ...data.orders.filter((o) => o.status === 'PICKED' && !!o.completedAt)].sort((a, b) => finishedAt(b) - finishedAt(a) || b.id - a.id)
	);
	const doneMatches = $derived.by(() => {
		const q = search.trim().toLowerCase();
		if (!q) return doneAll;
		return doneAll.filter((o) => o.orderNumber.toLowerCase().includes(q) || o.customerName.toLowerCase().includes(q) || (o.customerIco || '').toLowerCase().includes(q));
	});
	const doneOrders = $derived(search.trim() ? doneMatches : doneMatches.slice(0, DONE_SHOWN));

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
			if (match) goto(detailHref(match.id));
			else if (/^\d{6}(\d{2})?$/.test(c)) error(`Objednávka ${c} není mezi otevřenými – už je vyřízená, nebo ještě nedorazila z Pohody (zkus ⟳ Pohoda)`);
			else error('Tohle není číslo objednávky – vyber objednávku ze seznamu');
		},
		enabled: () => contactOrderId === null,
		onKey: (k) => {
			if (k === '0') goto(backHref);
			else if (doneView) return; // one list, no tabs
			else if (k === '1') tab = 'b2b';
			else if (k === '2') tab = 'b2c';
			else if (k === '3') goto('/tisk-objednavek');
		}
	});
	/** '2026-11-21' → '21. 11.' */
	const dayText = (d: string) => {
		const [, m, day] = d.slice(0, 10).split('-').map(Number);
		return Number.isFinite(m) && Number.isFinite(day) ? `${day}. ${m}.` : d;
	};
	const doneDay = (o: Order) => new Date(finishedDate(o)).toLocaleDateString('cs-CZ', { timeZone: 'Europe/Prague', day: 'numeric', month: 'numeric' });
</script>

{#snippet card(o: Order)}
	{@const activeItems = o.items.filter((x) => !x.removed)}
	{@const req = activeItems.reduce((s, x) => s + x.requestedQty, 0)}
	{@const pick = activeItems.reduce((s, x) => s + x.pickedQty, 0)}
	{@const isPicked = o.status === 'PICKED' && !!o.completedAt}
	{@const unfinished = needsFinish(o)}
	{@const pay = payState(o)}
	{@const pu = PAY_UI[pay.kind]}
	{@const delivery = deliveryOf(o.extraLines)
		.map((l) => l.text)
		.join(', ')}
	<!-- stripe on the left = payment (green: can be packed, red: unpaid, yellow: not verified) -->
	<div class="ocard {pay.ready ? 'pay-ok' : pay.kind === 'unpaid' ? 'pay-danger' : 'pay-warn'} {pay.kind === 'unpaid' ? 'is-stop' : isPicked ? 'is-done' : ''}">
		<a href={detailHref(o.id)} class="main">
			<div class="top">
				<span class="no">{o.orderNumber}</span>
				{#if doneView}
					<span class="date">hotovo {doneDay(o)}</span>
				{:else if o.orderDate}
					<span class="date">{dayText(o.orderDate)}</span>
				{/if}
				<span class="prog"><b>{pick}/{req}</b><span>{activeItems.length} pol.</span></span>
			</div>
			<div class="who">{o.customerName}</div>

			<!-- payment + status (from Shoptet intNote / Pohoda) -->
			<div class="chips">
				<span class="chip t-{pu.tone}" class:solid={pu.solid}><Icon name={pu.icon} />{pay.label}</span>
				{#if o.status === 'SYNCED_TO_POHODA'}
					<span class="chip t-mut"><Icon name="check" />Vyřízená – výdejka v Pohodě</span>
				{:else if unfinished}
					<!-- shown as the orange bar below -->
				{:else if isPicked}
					<span class="chip t-ok"><Icon name="clock" />Dokončeno – výdejka čeká ve frontě</span>
				{:else if o.status === 'PICKING'}
					<span class="chip t-warn">Rozpracováno na čtečce</span>
				{:else if o.shoptetStatus === 'Vyřizuje se'}
					<span class="chip t-warn">Vyřizuje se</span>
				{:else}
					<span class="chip">Nevyřízená</span>
				{/if}
				{#if o.customerIco}<span class="chip t-info">IČO {o.customerIco}</span>{/if}
			</div>
			{#if delivery || o.paymentType}
				<div class="meta">
					<Icon name={delivery ? 'truck' : 'card'} />
					<span>{delivery}{delivery && o.paymentType ? ' · ' : ''}{o.paymentType ?? ''}</span>
				</div>
			{/if}
			{#if unfinished}
				<div class="todo"><Icon name="check" />Napípáno – otevři a stiskni Dokončit</div>
			{/if}
		</a>
		<!-- call the customer: QR code for a phone (the scanners have no SIM) -->
		<button type="button" class="call" title="Zavolat zákazníkovi" aria-label="Zavolat zákazníkovi" onclick={() => (contactOrderId = o.id)}><Icon name="phone" size={22} /></button>
	</div>
{/snippet}

<div class="ui screen">
	<header class="hdr">
		<a href={backHref} class="back" aria-label="Zpět"><Icon name="back" /><span class="kc">0</span></a>
		<div class="tt">
			<h1>{doneView ? 'Hotové objednávky' : 'Vychystávání'}</h1>
			{#if doneView}
				<div class="sub"><span>{doneAll.length} hotových · nejnovější nahoře</span></div>
			{:else if !data.lastSync}
				<div class="sub"><span>stahuje se samo po {data.syncMinutes} min</span></div>
			{:else if data.lastSync.ok}
				<div class="sub"><span>staženo {syncTime} · samo po {data.syncMinutes} min</span></div>
			{:else}
				<div class="sub t-danger"><Icon name="warn" /><span>{syncTime} Pohoda neodpověděla</span></div>
			{/if}
		</div>
		{#if !doneView}
			<a href="/tisk-objednavek" class="btn" style="padding: 0 9px 0 8px; gap: 7px" title="Tisk objednávek (klávesa 3)"
				><span class="kc sm">3</span>Tisk{#if data.toPrint}<span class="pill">{data.toPrint}</span>{/if}</a
			>
		{/if}
	</header>

	<div class="bar">
		{#if !doneView}
			<!-- B2B (fitprosport, velkoobchod) vs B2C (fit-house) – keys 1 / 2 -->
			<div class="seg" role="tablist">
				<button type="button" role="tab" aria-selected={tab === 'b2b'} onclick={() => (tab = 'b2b')}>
					<span class="kc sm">1</span>B2B <small>fitprosport</small><span class="n">{b2bOrders.length}</span>
				</button>
				<button type="button" role="tab" aria-selected={tab === 'b2c'} onclick={() => (tab = 'b2c')}>
					<span class="kc sm">2</span>B2C <small>fit-house</small><span class="n">{b2cOrders.length}</span>
				</button>
			</div>
		{/if}
		<div class="r">
			<label class="field">
				<Icon name="search" />
				<input placeholder="Číslo, jméno, IČO" aria-label="Hledat číslo objednávky, jméno, IČO" bind:value={search} />
			</label>
			{#if !doneView}
				<button type="button" class="tgl" aria-pressed={onlyPaidOrCod} onclick={() => (onlyPaidOrCod = !onlyPaidOrCod)}>
					<span class="box"><Icon name="check" /></span><span>Jen<br />k expedici</span>
				</button>
				<!-- red after a failed automatic pull: "try again by hand" -->
				<button type="button" class="btn icon {data.lastSync && !data.lastSync.ok ? 'tone t-danger' : 'quiet'}" style="width: 42px; height: 42px" title="Stáhnout objednávky z Pohody teď" aria-label="Stáhnout objednávky z Pohody teď" disabled={syncing} onclick={sync}>
					<span class:spin={syncing}><Icon name="sync" /></span>
				</button>
			{/if}
		</div>
	</div>

	<div class="list">
		{#if doneView}
			{#each doneOrders as o (o.id)}
				{@render card(o)}
			{:else}
				<div class="empty">
					<span class="ico"><Icon name="search" /></span>
					<b>Žádná hotová objednávka</b>
					{search.trim() ? 'Zkus jiné číslo nebo jméno, nebo objednávku pípni.' : 'Dokončené objednávky se tu objeví samy.'}
				</div>
			{/each}
			{#if !search.trim() && doneMatches.length > DONE_SHOWN}
				<p class="hint">Zobrazeno {DONE_SHOWN} nejnovějších z {doneMatches.length} – starší najdeš hledáním nebo pípnutím.</p>
			{/if}
		{:else}
			{#each visibleOrders as o (o.id)}
				{@render card(o)}
			{:else}
				<div class="empty">
					<span class="ico"><Icon name="search" /></span>
					<b>Žádné objednávky v této kategorii.</b>
					{#if !search.trim()}Vyřízenou objednávku najdeš vyhledáním (číslo nebo jméno), pípnutím nebo v Hotových objednávkách.{:else}Hledá se i mezi vyřízenými.{/if}
				</div>
			{/each}
			<a href="/picking?view=done" class="more"><Icon name="check" /><span>Hotové objednávky</span><Icon name="chev" /></a>
		{/if}
	</div>
</div>

{#if contactOrderId !== null}
	<CustomerContact orderId={contactOrderId} onclose={() => (contactOrderId = null)} />
{/if}
