<script lang="ts">
	import '../app.css';
	import '$lib/components/home/fonts.css';
	import '$lib/ui/ui.css';
	import Icon from '$lib/ui/Icon.svelte';
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { afterNavigate } from '$app/navigation';
	import { ui, unlockAudio } from '$lib/feedback.svelte';
	import PinLock from '$lib/components/PinLock.svelte';
	import ShiftQuestion from '$lib/components/ShiftQuestion.svelte';
	import GymMember from '$lib/components/GymMember.svelte';
	import ProductLocations from '$lib/components/ProductLocations.svelte';
	import { ask, closeAsk } from '$lib/askLocation.svelte';
	import { reportError } from '$lib/clientErrors';
	let { children } = $props();

	let pohodaStatus = $state<{ online: boolean; pendingCount: number } | null>(null);
	type ShiftQ = { id: number; day: string; dayWord: string; start: string; lastActivity: string | null; usualEnd: string };
	let me = $state<{ operator: { code: string; name: string } | null; hasOperators: boolean; shiftStart?: string | null; shiftQuestion?: ShiftQ | null } | null>(null);
	/** menu under the initials: lock / end of the working day */
	let menu = $state(false);
	let endArmed = $state(false);
	let bye = $state('');
	let now = $state(Date.now());
	const hm = (d: Date) => d.toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' });
	const dur = (ms: number) => {
		const m = Math.max(0, Math.round(ms / 60000));
		return `${Math.floor(m / 60)} h ${m % 60} min`;
	};
	async function endDay() {
		if (!endArmed) {
			endArmed = true;
			setTimeout(() => (endArmed = false), 5000);
			return;
		}
		try {
			const r = await (await fetch('/api/auth/end-shift', { method: 'POST' })).json();
			bye = r.start && r.end ? `Odpracováno dnes ${dur(new Date(r.end).getTime() - new Date(r.start).getTime())} (${hm(new Date(r.start))}–${hm(new Date(r.end))}). Hezký večer! 👋` : 'Hezký večer! 👋';
		} catch {
			bye = 'Chyba spojení – zkus to znovu';
			return;
		}
		menu = false;
		endArmed = false;
		if (me) me.operator = null;
		setTimeout(() => (bye = ''), 8000);
	}

	// The PIN lock applies to the PDA app, not to the admin pages on the PC
	const isAdminArea = $derived(page.url.pathname.startsWith('/admin') || page.url.pathname === '/device');
	const locked = $derived(!isAdminArea && me !== null && !me.operator);
	$effect(() => {
		ui.locked = locked;
	});

	async function checkStatus() {
		try {
			pohodaStatus = await (await fetch('/api/pohoda/status')).json();
		} catch {}
	}
	async function checkMe() {
		try {
			me = await (await fetch('/api/auth/me')).json();
		} catch {}
	}

	function logout() {
		navigator.sendBeacon('/api/auth/logout');
		if (me) me.operator = null;
		menu = false;
	}

	onMount(() => {
		checkStatus();
		checkMe();
		const id = setInterval(() => {
			checkStatus();
			checkMe();
			now = Date.now();
		}, 10000);
		// Screen locked / app hidden -> log out; PIN is required again after unlocking
		const onVis = () => {
			if (document.visibilityState === 'hidden' && me?.operator && !isAdminArea) logout();
		};
		document.addEventListener('visibilitychange', onVis);
		return () => {
			clearInterval(id);
			document.removeEventListener('visibilitychange', onVis);
		};
	});

	// errors outside page rendering (buttons, scans, map) go to the server log too
	onMount(() => {
		const onErr = (e: ErrorEvent) => reportError('error', e.error ?? e.message);
		const onRej = (e: PromiseRejectionEvent) => reportError('promise', e.reason);
		window.addEventListener('error', onErr);
		window.addEventListener('unhandledrejection', onRej);
		return () => {
			window.removeEventListener('error', onErr);
			window.removeEventListener('unhandledrejection', onRej);
		};
	});

	// Gym card tapped (the WMS Android app sends every NFC card as the "wms-nfc" event)
	let gymCard = $state<string | null>(null);
	onMount(() => {
		const onNfc = (e: Event) => {
			const uid = String((e as CustomEvent).detail?.uid ?? '').toLowerCase();
			if (!/^[0-9a-f]{8,}$/.test(uid) || isAdminArea || locked) return;
			gymCard = uid.slice(0, 8); // the gym stores the first 4 bytes of the chip
		};
		window.addEventListener('wms-nfc', onNfc);
		return () => window.removeEventListener('wms-nfc', onNfc);
	});

	let topBar = $state(0);
	$effect(() => {
		document.documentElement.style.setProperty('--top-bar', `${topBar}px`);
	});

	let lastKey = 0;
	// Usage tracking (admin → Používání čtečky): which screen opened, from where, and how
	let keyAt = 0;
	let burst = 0;
	let scanAt = 0;
	let tapAt = 0;
	const norm = (p: string) => p.replace(/\/\d+(?=\/|$)/g, '/[id]');
	afterNavigate((nav) => {
		const to = nav.to?.url.pathname;
		const from = nav.from?.url.pathname;
		if (!to || !from || to.startsWith('/admin') || norm(to) === norm(from) || locked) return;
		const t = performance.now();
		const via = nav.type === 'popstate' ? 'back' : t - scanAt < 2000 ? 'scan' : t - keyAt < 2000 ? 'key' : t - tapAt < 2000 || nav.type === 'link' ? 'tap' : 'auto';
		try {
			const body = JSON.stringify({ path: norm(to), from: norm(from), via });
			if (!navigator.sendBeacon?.('/api/usage', body)) fetch('/api/usage', { method: 'POST', body, keepalive: true }).catch(() => {});
		} catch {
			/* tracking must never break the app */
		}
	});

	function onkeydown(e: KeyboardEvent) {
		unlockAudio();
		const now = performance.now();
		const fast = now - lastKey < 50;
		lastKey = now;
		// a scanner types a fast burst ending with Enter; a person presses one key
		burst = fast ? burst + 1 : 1;
		if (e.key === 'Enter' && burst >= 4) scanAt = now;
		else if (!fast) keyAt = now;
		if (ui.alert && (e.key === 'Enter' || e.key === 'Escape') && !fast && Date.now() - ui.alertAt > 600) {
			e.preventDefault();
			ui.alert = '';
		}
	}
</script>

<svelte:window {onkeydown} onpointerdown={() => ((tapAt = performance.now()), unlockAudio())} />

{#if locked}
	<PinLock hasOperators={me?.hasOperators ?? true} onlogin={(op) => ((me = { operator: op, hasOperators: true }), checkMe())} />
	{#if bye}
		<div class="fixed inset-x-2 top-2 z-[60] rounded-xl bg-emerald-800 p-3 text-center text-sm font-black text-white">{bye}</div>
	{/if}
{:else if me?.operator && !isAdminArea}
	{#if me.shiftQuestion}
		{#key me.shiftQuestion.id}
			<ShiftQuestion q={me.shiftQuestion} ondone={() => (me && (me.shiftQuestion = null), checkMe())} />
		{/key}
	{/if}
	{#if menu}
		<!-- operator menu (opened from the initials in the system strip) -->
		<div class="ui">
			<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
			<div class="scrim" style="z-index: 40" onclick={() => (menu = false)}>
				<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
				<div class="sheet" style="z-index: 50" onclick={(e) => e.stopPropagation()}>
					<h2>{me.operator.name}</h2>
					<div class="hint" style="text-align: left">
						{#if me.shiftStart}
							V práci od <b style="color: var(--ink)">{hm(new Date(me.shiftStart))}</b> · {dur(now - new Date(me.shiftStart).getTime())}
						{:else}
							Docházka neběží
						{/if}
					</div>
					<button type="button" class="btn" onclick={logout}><Icon name="lock" />Zamknout (pauza)</button>
					<button type="button" class="btn {endArmed ? 'tone t-danger' : 'tone t-warn'}" onclick={endDay}>
						{#if endArmed}Opravdu končíš? Ťukni znovu{:else}<Icon name="home" />Končím – jdu domů{/if}
					</button>
					<button type="button" class="btn quiet" onclick={() => (menu = false)}>Zpět</button>
				</div>
			</div>
		</div>
	{/if}
{/if}

<div class="flex min-h-dvh flex-col">
	<!-- its height is published as --top-bar, so full-screen pages (pokladna…) fit under it -->
	<div bind:offsetHeight={topBar}>
	{#if isAdminArea}
		{#if pohodaStatus && !pohodaStatus.online}
			<a
				href="/sync"
				class="flex items-center justify-between bg-amber-600 px-2.5 py-1 text-xs font-black text-black"
			>
				<span>⚠ POHODA NEPŘIPOJENA (E-shop fallback)</span>
				{#if pohodaStatus.pendingCount > 0}
					<span class="rounded bg-black/25 px-1.5 py-0.5 text-[11px] text-white">
						Ve frontě: {pohodaStatus.pendingCount}
					</span>
				{/if}
			</a>
		{:else if pohodaStatus?.online && pohodaStatus.pendingCount > 0}
			<a
				href="/sync"
				class="flex items-center justify-between bg-emerald-700 px-2.5 py-1 text-xs font-black text-white"
			>
				<span>🟢 Pohoda připojena · Ve frontě: {pohodaStatus.pendingCount}</span>
				<span class="rounded bg-black/30 px-1.5 py-0.5 text-[11px]">Zapsat →</span>
			</a>
		{/if}
	{:else}
		<!-- system strip of the scanner: Pohoda on the left, who is logged in on the right – in the flow, covers nothing -->
		{@const offline = !!pohodaStatus && !pohodaStatus.online}
		{@const queue = !!pohodaStatus?.online && pohodaStatus.pendingCount > 0}
		<div class="ui">
			<div class="sys {offline ? 'offline' : queue ? 'queue' : ''}">
				{#if offline}
					<a href="/sync" class="st">
						<Icon name="warn" size={16} />
						<span class="cut">Pohoda nepřipojena · e-shop fallback</span>
						{#if pohodaStatus && pohodaStatus.pendingCount > 0}<span class="q">Ve frontě: {pohodaStatus.pendingCount}</span>{/if}
					</a>
				{:else if queue}
					<a href="/sync" class="st">
						<span class="dot"></span>
						<span class="cut">Pohoda připojena</span>
						<span class="q">Ve frontě: {pohodaStatus?.pendingCount} · Zapsat ›</span>
					</a>
				{:else}
					<span class="st">{#if pohodaStatus?.online}<span class="dot"></span>Pohoda připojena{/if}</span>
				{/if}
				{#if me?.operator}
					<button type="button" class="op" title="Pauza / konec směny" onclick={() => ((menu = !menu), (endArmed = false), (now = Date.now()))}>
						<Icon name="user" /><b>{me.operator.code}</b>
					</button>
				{/if}
			</div>
		</div>
	{/if}
	</div>

	{@render children()}
</div>

{#if gymCard && !locked}
	{#key gymCard}
		<GymMember hex={gymCard} onclose={() => (gymCard = null)} />
	{/key}
{/if}

{#if ask.value && !locked}
	{#key ask.value.product.id}
		<ProductLocations
			product={ask.value.product}
			unit={ask.value.unit}
			mode="ask"
			onclose={closeAsk}
			onchange={(p) => ask.value?.onchange?.(p.map((x) => ({ location: x.location, unit: x.unit })))}
		/>
	{/key}
{/if}

{#if ui.flash === 'ok'}
	<div class="pointer-events-none fixed inset-0 z-40 bg-green-500/60"></div>
{/if}

{#if ui.alert}
	<div class="fixed inset-0 z-50 flex flex-col items-center justify-center gap-6 bg-red-700 p-4 text-center">
		<div class="text-6xl">⚠</div>
		<div class="text-2xl font-black">{ui.alert}</div>
		<button class="btn w-full bg-white text-red-700" onclick={() => Date.now() - ui.alertAt > 600 && (ui.alert = '')}>
			OK (Enter)
		</button>
	</div>
{/if}
