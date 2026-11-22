<script lang="ts">
	/**
	 * Home screen of the scanner. The two things done all day get the big buttons (1 Vychystávání on
	 * top, 5 Pokladna at the bottom, by the thumb); the warehouse tools sit between them in a grid;
	 * everything used now and then is one key further under 9 Další (9 → 1 … 9 → 7).
	 * Tisk objednávek lives inside Vychystávání (key 3 there) – the hero shows how many wait.
	 * Scanning works on both screens: product EAN → info, position QR → the map.
	 */
	import '$lib/components/home/fonts.css';
	import { onMount } from 'svelte';
	import { goto, invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import { useBarcodeScanner } from '$lib/scanner.svelte';
	import { ui } from '$lib/feedback.svelte';
	import { parseLocation } from '$lib/warehouse/layout';
	import HomeIcon, { type HomeIconName } from '$lib/components/home/HomeIcon.svelte';

	let { data } = $props();
	const s = $derived(data.stats);

	type Tone = 'teal' | 'blue' | 'yellow' | 'violet' | 'orange' | 'green' | 'gray';
	type Item = { k: string; href: string; label: string; sub: string; icon: HomeIconName; tone: Tone };

	/** the "Další" screen is open (a state of this page, key 0 closes it) */
	// /?more=1 opens it straight away – the way back from a screen that was opened from here (Hotové objednávky)
	let more = $state(page.url.searchParams.has('more'));

	const tiles = $derived<Item[]>([
		{ k: '2', href: '/receiving', label: 'Příjemky', sub: s?.receivingOpen ? `${s.receivingOpen} ${plural(s.receivingOpen, 'rozdělaná', 'rozdělané', 'rozdělaných')}` : 'naskladnění', icon: 'recv', tone: 'teal' },
		{ k: '3', href: '/lookup', label: 'Produkty', sub: 'info, sklad, EANy', icon: 'info', tone: 'blue' },
		{ k: '4', href: '/pozice', label: 'Mapa skladu', sub: 'regály a pozice', icon: 'map', tone: 'yellow' }
	]);

	// Fixed digits: a hidden item (no fitko, no bank permission) leaves a gap, the others never move.
	const moreItems = $derived<Item[]>([
		{ k: '1', href: '/zasilky', label: 'Kde je zásilka?', sub: 'když volá zákazník · GLS, Zásilkovna', icon: 'zas', tone: 'blue' },
		{ k: '2', href: '/faktury', label: 'Faktury', sub: 'z výdejek do Pohody', icon: 'inv', tone: 'violet' },
		{ k: '3', href: '/sync', label: 'Synchronizace Pohoda', sub: 'fronta, sklad, objednávky', icon: 'sync', tone: 'teal' },
		{ k: '4', href: '/missing-ean', label: 'Kontroly EANů a cen', sub: 'chybějící a podezřelé údaje', icon: 'ean', tone: 'yellow' },
		...(data.gym ? [{ k: '5', href: '/gym', label: 'Fitko – karta člena', sub: 'ruční zadání karty', icon: 'gym', tone: 'green' } as Item] : []),
		...(data.canBank ? [{ k: '6', href: '/bank', label: 'Pohyby na účtu', sub: 'příchozí platby', icon: 'bank', tone: 'orange' } as Item] : []),
		{ k: '7', href: '/picking?view=done&from=home', label: 'Hotové objednávky', sub: 'najít vyřízenou · platba při odběru', icon: 'done', tone: 'green' }
	]);

	function plural(n: number, one: string, few: string, many: string) {
		return n === 1 ? one : n >= 2 && n <= 4 ? few : many;
	}
	/** '2026-11-18' → '18. 11.' */
	const dayText = (d: string) => {
		const [, m, day] = d.split('-').map(Number);
		return Number.isFinite(m) && Number.isFinite(day) ? `${day}. ${m}.` : d;
	};

	// Pokladna keeps its receipt in this scanner's storage – show that one is waiting there
	let cart = $state({ items: 0, parked: 0 });
	onMount(() => {
		try {
			const d = JSON.parse(localStorage.getItem('wms_pos_carts_v1') || 'null');
			cart = { items: Array.isArray(d?.cart) ? d.cart.length : 0, parked: Array.isArray(d?.parked) ? d.parked.length : 0 };
		} catch {
			/* storage not readable – the button just shows no receipt */
		}
	});

	// The PIN lock is client-side: reload the menu flags after each login / logout
	let wasLocked: boolean | null = null;
	$effect(() => {
		const l = ui.locked;
		if (wasLocked !== null && l !== wasLocked) invalidateAll();
		wasLocked = l;
	});

	// the numbers stay fresh while the menu is left open on the table
	$effect(() => {
		const t = setInterval(() => {
			if (!ui.locked && document.visibilityState === 'visible') invalidateAll();
		}, 60_000);
		return () => clearInterval(t);
	});

	useBarcodeScanner({
		onScan: (code) => {
			// a position QR opens the map with that place lit up
			const loc = parseLocation(code);
			goto(loc ? `/pozice?loc=${loc}` : `/lookup?code=${encodeURIComponent(code)}`);
		},
		onKey: (k) => {
			if (more) {
				if (k === '0') more = false;
				else {
					const it = moreItems.find((i) => i.k === k);
					if (it) goto(it.href);
				}
				return;
			}
			if (k === '1') goto('/picking');
			else if (k === '5') goto('/pos');
			else if (k === '9') more = true;
			else {
				const it = tiles.find((i) => i.k === k);
				if (it) goto(it.href);
			}
		}
	});
</script>

<div class="home">
	{#if more}
		<div class="head">
			<button type="button" class="back" onclick={() => (more = false)}><span class="kc">0</span>Zpět</button>
			<h1>Další</h1>
		</div>
		<nav class="rows" aria-label="Další">
			{#each moreItems as it (it.k)}
				<a href={it.href} class="row">
					<span class="kc">{it.k}</span>
					<span class="ico {it.tone}"><HomeIcon name={it.icon} size={22} /></span>
					<span class="txt"><span class="lb">{it.label}</span><span class="sub">{it.sub}</span></span>
					<span class="chev"><HomeIcon name="chev" size={16} stroke={2} /></span>
				</a>
			{/each}
		</nav>
		<p class="tip">Tisk objednávek najdeš ve Vychystávání (1, potom 3).</p>
	{:else}
		<a href="/picking" class="hero pick">
			<span class="top"><span class="kc">1</span><span class="name">Vychystávání</span><HomeIcon name="chev" size={18} stroke={2.2} /></span>
			{#if s}
				<span class="mid">
					<span class="num">{s.toPick}</span>
					<span class="what">{plural(s.toPick, 'objednávka', 'objednávky', 'objednávek')}<br />k vychystání</span>
				</span>
				<span class="chips">
					{#if s.b2b}<span class="chip">{s.b2b} B2B</span>{/if}
					{#if s.oldest}<span class="chip">nejstarší {dayText(s.oldest)}</span>{/if}
					{#if s.toPrint}<span class="chip">{s.toPrint} k tisku</span>{/if}
				</span>
				{#if s.unfinished}
					<span class="warn">{s.unfinished} {plural(s.unfinished, 'napípaná čeká', 'napípané čekají', 'napípaných čeká')} na Dokončit</span>
				{/if}
			{:else}
				<span class="mid"><span class="what">objednávky, tisk, štítky</span></span>
			{/if}
		</a>

		<div class="grid">
			{#each tiles as it (it.k)}
				<a href={it.href} class="tile">
					<span class="top"><span class="kc">{it.k}</span><span class="ico {it.tone}"><HomeIcon name={it.icon} size={24} /></span></span>
					<span class="txt"><span class="lb">{it.label}</span><span class="sub">{it.sub}</span></span>
				</a>
			{/each}
			<button type="button" class="tile quiet" onclick={() => (more = true)}>
				<span class="top"><span class="kc">9</span><span class="ico gray"><HomeIcon name="more" size={24} /></span></span>
				<span class="txt"><span class="lb">Další</span><span class="sub">méně časté věci</span></span>
			</button>
		</div>

		<a href="/pos" class="hero pos">
			<span class="top"><span class="kc">5</span><span class="name">Pokladna</span><HomeIcon name="chev" size={18} stroke={2.2} /></span>
			<span class="mid">
				<span class="ico"><HomeIcon name="pos" size={30} stroke={1.6} /></span>
				<span class="what">
					{#if cart.items}
						<b>Rozdělaná účtenka</b>
						<span>{cart.items} {plural(cart.items, 'položka', 'položky', 'položek')} v košíku</span>
					{:else}
						<b>Nový prodej</b>
						<span>hotově · kartou · QR</span>
					{/if}
				</span>
			</span>
			<span class="foot">
				<span>{#if s}dnes {s.salesToday} {plural(s.salesToday, 'prodej', 'prodeje', 'prodejů')}{/if}</span>
				{#if cart.parked}<span>{cart.parked} {plural(cart.parked, 'odložená', 'odložené', 'odložených')}</span>{/if}
			</span>
		</a>
	{/if}
	<div class="hint"><HomeIcon name="info" size={16} stroke={1.8} />Pípni EAN nebo QR regálu</div>
</div>

<style>
	.home {
		--surf: #11171e;
		--surf2: #1a232d;
		--line: #26313c;
		--ink: #f3f6f8;
		--mut: #93a3b3;
		--acc: #ff8a3d;
		--acc-ink: #1b0f05;
		--paper: #eef1f4;
		--paper-ink: #0e161e;
		--paper-mut: #50606d;
		--f-ui: 'Barlow Semi Condensed', 'Arial Narrow', system-ui, sans-serif;
		--f-num: 'Barlow Condensed', 'Arial Narrow', system-ui, sans-serif;
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 8px;
		/* fills what the layout leaves under its top bar (a measured calc() height was 1px off → the whole page scrolled) */
		flex: 1 1 0;
		min-height: 0;
		/* the bottom strip stays free for the operator chip of the layout (bottom right) */
		padding: 10px 10px 30px;
		overflow-y: auto;
		background: #000;
		color: var(--ink);
		font: 500 16px/1.2 var(--f-ui);
		-webkit-font-smoothing: antialiased;
	}
	a,
	button {
		color: inherit;
		text-decoration: none;
		text-align: left;
		-webkit-tap-highlight-color: transparent;
	}
	a:focus-visible,
	button:focus-visible {
		outline: 3px solid var(--ink);
		outline-offset: 2px;
	}

	/* the digit, drawn like the legend of a hardware key */
	.kc {
		display: inline-grid;
		place-items: center;
		flex: none;
		width: 28px;
		height: 28px;
		border-radius: 8px;
		border: 1.5px solid #3b4b5b;
		background: #070b10;
		box-shadow: inset 0 -2px 0 var(--line);
		font: 600 17px/1 var(--f-ui);
		font-variant-numeric: tabular-nums;
		color: var(--ink);
	}

	/* ---------- the two big buttons ---------- */
	.hero {
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		gap: 8px;
		border-radius: 18px;
		padding: 11px 14px 12px;
		transition: transform 0.08s;
	}
	.hero:active,
	.tile:active {
		transform: scale(0.985);
	}
	.hero .top {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.hero .name {
		flex: 1;
		font: 600 20px/1 var(--f-ui);
	}
	.hero .mid {
		display: flex;
		align-items: flex-end;
		gap: 12px;
	}

	.pick {
		flex: 1.3 1 0;
		background: var(--acc);
		color: var(--acc-ink);
	}
	.pick .kc {
		background: var(--acc-ink);
		border-color: var(--acc-ink);
		box-shadow: none;
		color: var(--acc);
	}
	.pick .num {
		font: 600 88px/0.8 var(--f-num);
		letter-spacing: -0.02em;
		font-variant-numeric: tabular-nums;
	}
	.pick .what {
		padding-bottom: 2px;
		font: 500 18px/1.12 var(--f-ui);
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		min-height: 25px;
	}
	.chip {
		border: 1.5px solid currentColor;
		border-radius: 7px;
		padding: 4px 8px;
		font: 600 14px/1 var(--f-ui);
		white-space: nowrap;
	}
	.warn {
		border-radius: 9px;
		padding: 7px 10px;
		background: var(--acc-ink);
		color: var(--acc);
		font: 600 15px/1.1 var(--f-ui);
	}

	.pos {
		flex: 0.95 1 0;
		background: var(--paper);
		color: var(--paper-ink);
	}
	.pos .kc {
		background: var(--paper-ink);
		border-color: var(--paper-ink);
		box-shadow: none;
		color: var(--paper);
	}
	.pos .mid {
		align-items: center;
	}
	.pos .ico {
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		border-radius: 13px;
		background: #0f7a45;
		color: #fff;
	}
	.pos .what {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
	}
	.pos .what b {
		font: 600 28px/1 var(--f-num);
	}
	.pos .what span {
		font: 500 15px/1.1 var(--f-ui);
		color: var(--paper-mut);
	}
	/* a receipt's tear line */
	.pos .foot {
		display: flex;
		justify-content: space-between;
		gap: 10px;
		min-height: 22px;
		border-top: 1.5px dashed #b4bec8;
		padding-top: 8px;
		font: 600 14px/1 var(--f-ui);
		color: var(--paper-mut);
	}

	/* ---------- grid of tools ---------- */
	.grid {
		flex: 1.5 1 0;
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		/* 1fr = never smaller than the tile's content: on a short screen the page scrolls instead of clipping */
		grid-auto-rows: 1fr;
		gap: 8px;
	}
	.tile {
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		gap: 6px;
		min-width: 0;
		border: 1px solid var(--line);
		border-radius: 16px;
		padding: 9px 11px 10px;
		background: var(--surf);
		transition: transform 0.08s;
	}
	.tile:active,
	.row:active {
		background: var(--surf2);
	}
	.tile.quiet {
		background: transparent;
		border-style: dashed;
		border-color: #33414f;
	}
	.tile .top {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	.tile .ico {
		width: 38px;
		height: 38px;
	}
	.txt {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
	}
	.lb {
		font: 600 20px/1.05 var(--f-ui);
	}
	.sub {
		overflow: hidden;
		font: 500 14px/1.1 var(--f-ui);
		color: var(--mut);
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/* icon on a tinted chip – the only place the accent colours appear */
	.ico {
		display: grid;
		place-items: center;
		flex: none;
		width: 40px;
		height: 40px;
		border-radius: 12px;
		background: color-mix(in srgb, currentColor 15%, transparent);
	}
	.teal { color: #3fd0a4; }
	.blue { color: #6ab4ff; }
	.yellow { color: #f4c542; }
	.violet { color: #b9a2ff; }
	.orange { color: #ff8a3d; }
	.green { color: #7ddc6a; }
	.gray { color: #9aa8b6; }

	/* ---------- "Další" ---------- */
	.head {
		display: flex;
		align-items: center;
		gap: 14px;
	}
	.head h1 {
		margin: 0;
		font: 600 30px/1 var(--f-num);
	}
	.back {
		display: flex;
		align-items: center;
		gap: 9px;
		height: 48px;
		border: 1px solid var(--line);
		border-radius: 12px;
		padding: 0 14px 0 9px;
		background: var(--surf);
		font: 600 17px/1 var(--f-ui);
	}
	.rows {
		display: flex;
		flex-direction: column;
	}
	.row {
		display: grid;
		grid-template-columns: 28px 40px minmax(0, 1fr) 16px;
		align-items: center;
		gap: 12px;
		min-height: 68px;
		border-bottom: 1px solid var(--line);
		padding: 0 4px;
	}
	.row:last-child {
		border-bottom: 0;
	}
	.chev {
		color: var(--mut);
	}
	.tip {
		margin: 6px 4px 0;
		font: 500 14px/1.3 var(--f-ui);
		color: var(--mut);
	}

	.hint {
		position: absolute;
		left: 14px;
		bottom: 7px;
		display: flex;
		align-items: center;
		gap: 7px;
		font: 500 13px/1 var(--f-ui);
		color: #6f7f8f;
		pointer-events: none;
	}

	/* short screens (the scanners): the same layout, just tighter, so nothing scrolls */
	@media (max-height: 700px) {
		.home { gap: 6px; padding: 8px 8px 26px; }
		.hero { gap: 6px; padding: 9px 12px 10px; border-radius: 16px; }
		.pick .num { font-size: 66px; }
		.pick .what { font-size: 16px; }
		.chip { padding: 3px 7px; font-size: 13px; }
		.chips { min-height: 0; }
		.warn { padding: 5px 9px; font-size: 14px; }
		.pos .ico { width: 36px; height: 36px; }
		.pos .what b { font-size: 24px; }
		.pos .foot { padding-top: 6px; min-height: 0; }
		.grid { gap: 6px; }
		.tile { gap: 4px; padding: 7px 10px 8px; }
		.tile .ico { width: 32px; height: 32px; }
		.lb { font-size: 18px; }
		.sub { font-size: 13px; }
		/* seven rows of Další fit under the system strip */
		.row { min-height: 56px; }
		.head .back { height: 44px; }
	}
	@media (max-height: 560px) {
		.hero .name { font-size: 18px; }
		.pick .num { font-size: 54px; }
		.pos .ico { display: none; }
		.tile .sub { display: none; }
		.tile .ico { width: 28px; height: 28px; }
		.kc { width: 24px; height: 24px; font-size: 15px; }
	}

	@media (prefers-reduced-motion: reduce) {
		.hero,
		.tile {
			transition: none;
		}
	}
</style>
