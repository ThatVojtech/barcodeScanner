<script lang="ts">
	/**
	 * Gym member window: opens over any page when a gym card is tapped (NFC event from the WMS app).
	 * Shows access, membership / entries, passes, turnstile history, gym web orders; "Prodloužit" sells.
	 */
	import { ok, buzz, ui } from '$lib/feedback.svelte';
	import GymSell from './GymSell.svelte';

	type View = {
		hex: string;
		status: 'active' | 'expired' | 'unassigned' | 'unknown-customer';
		source?: string | null;
		validTo?: string | null;
		customer: { id: number; firstName: string; lastName: string; email?: string; phoneNumber?: string; isStudent?: boolean } | null;
		summary?: { hasActiveMembership: boolean; membershipValidTo: string | null; remainingEntries: number; activeEntryPasses: number } | null;
		passes?: { id: number; totalEntries: number; remainingEntries: number; purchasedAt: string }[];
		recent?: { at: string; ok: boolean; reason: string | null }[];
	};
	type Order = { vs: string; product: string; expectedAmount: number; paidAmount: number; status: string; createdAt: string };

	let { hex, onclose }: { hex: string; onclose: () => void } = $props();

	let screen = $state<'loading' | 'member' | 'sell' | 'error'>('loading');
	let view = $state<View | null>(null);
	let open = $state<Order[]>([]);
	let past = $state<Order[]>([]);
	let ordersNote = $state('');
	let errorMsg = $state('');
	let resumeVs = $state<string | null>(null);

	$effect(() => {
		ui.overlay = true;
		return () => (ui.overlay = false);
	});
	$effect(() => {
		lookup(hex);
	});

	async function lookup(h: string, quiet = false) {
		screen = 'loading';
		open = [];
		past = [];
		ordersNote = '';
		try {
			const res = await fetch(`/api/gym/card/${h}`);
			const data = await res.json();
			if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
			view = data;
			screen = 'member';
			if (!quiet) data.status === 'active' ? ok() : buzz();
			if (data.customer) loadOrders(data.customer.id);
		} catch (e) {
			errorMsg = (e as Error).message;
			screen = 'error';
			buzz();
		}
	}

	async function loadOrders(id: number) {
		try {
			const res = await fetch(`/api/gym/customers/${id}/orders`);
			const data = await res.json();
			if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
			if (view?.customer?.id !== id) return;
			open = data.open ?? [];
			past = (data.orders ?? []).filter((o: Order) => o.status === 'PAID').slice(0, 3);
		} catch (e) {
			ordersNote = 'Platby z gym webu nedostupné: ' + (e as Error).message;
		}
	}

	/** gym web rule: entries and a monthly membership can't run at the same time */
	const blocked = $derived({
		entries: !!view?.summary?.hasActiveMembership && (view?.summary?.remainingEntries ?? 0) === 0,
		membership: (view?.summary?.remainingEntries ?? 0) > 0
	});
	const hint = $derived(
		!view?.summary
			? ''
			: view.summary.remainingEntries > 0
				? `Má ${view.summary.remainingEntries} nevyčerpaných vstupů – měsíční permici nejde prodat, dokud je nevyčerpá.`
				: view.summary.hasActiveMembership
					? `Má aktivní permici do ${fmtDate(view.summary.membershipValidTo)} – vstupy nejde prodat, jen prodloužit permici.`
					: ''
	);

	function fmtDate(s: string | null | undefined) {
		if (!s) return '—';
		if (/^\d{2}\/\d{2}\/\d{4}$/.test(s)) return s.replaceAll('/', '. ');
		const d = new Date(s);
		return isNaN(d.getTime()) ? s : d.toLocaleDateString('cs-CZ');
	}
	const fmtDateTime = (s: string) => {
		const d = new Date(s);
		return isNaN(d.getTime()) ? s : d.toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
	};
	const telOf = (p: string) => {
		let n = p.replace(/[^\d+]/g, '');
		if (/^\d{9}$/.test(n)) n = '+420' + n;
		return n;
	};

	function onKey(e: KeyboardEvent) {
		if (screen === 'sell' || e.target instanceof HTMLInputElement) return;
		if (e.key === '0' || e.key === 'Escape') {
			e.preventDefault();
			onclose();
		} else if (screen === 'member' && view?.customer && (e.key === '1' || e.key === 'Enter')) {
			e.preventDefault();
			resumeVs = null;
			screen = 'sell';
		}
	}

	const statusText = { active: 'AKTIVNÍ – MŮŽE DOVNITŘ', expired: 'NEAKTIVNÍ', 'unknown-customer': 'KARTA BEZ ČLENA', unassigned: 'NEZNÁMÁ KARTA' };
	const statusClass = { active: 'bg-green-600', expired: 'bg-red-600', 'unknown-customer': 'bg-orange-600', unassigned: 'bg-orange-600' };
</script>

<svelte:window onkeydown={onKey} />

<div class="fixed inset-0 z-50 flex flex-col overflow-auto bg-gray-950">
	<div class="flex items-center justify-between border-b border-gray-800 px-2.5 py-1.5">
		<span class="text-sm font-black">🏋 Fitko · karta <span class="font-mono text-gray-400">{hex.slice(0, 8)}</span></span>
		<button class="rounded-lg bg-gray-800 px-2.5 py-1 text-xs font-bold" onclick={onclose}>✕ Zavřít (0)</button>
	</div>

	{#if screen === 'loading'}
		<div class="flex flex-1 items-center justify-center text-2xl font-bold text-yellow-300">Hledám člena…</div>
	{:else if screen === 'error'}
		<div class="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
			<div class="text-2xl font-black text-red-400">Chyba</div>
			<div class="text-sm text-gray-300">{errorMsg}</div>
			<button class="btn bg-gray-800" onclick={() => lookup(hex)}>Zkusit znovu</button>
		</div>
	{:else if screen === 'sell' && view?.customer}
		<GymSell
			customer={view.customer}
			{hint}
			{blocked}
			{resumeVs}
			onBack={() => (screen = 'member')}
			onDone={() => lookup(hex, true)}
		/>
	{:else if view}
		<div class="px-3 py-2.5 text-center text-xl font-black text-white {statusClass[view.status]}">{statusText[view.status]}</div>
		<div class="flex-1 space-y-2.5 p-2.5">
			{#if view.customer}
				<div>
					<div class="text-2xl leading-tight font-black">{view.customer.firstName} {view.customer.lastName}</div>
					<div class="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-400">
						<span>#{view.customer.id}</span>
						{#if view.customer.isStudent}<span class="rounded bg-blue-900 px-1.5 text-blue-200">student</span>{/if}
						{#if view.customer.phoneNumber}
							<a href="tel:{telOf(view.customer.phoneNumber)}" class="rounded bg-emerald-800 px-2 py-0.5 font-bold text-white">📞 {view.customer.phoneNumber}</a>
						{/if}
						{#if view.customer.email}<span class="break-all">{view.customer.email}</span>{/if}
					</div>
				</div>

				<div class="grid grid-cols-2 gap-2">
					<div class="rounded-xl bg-gray-900 p-2.5">
						<div class="text-[10px] text-gray-400 uppercase">Permice do</div>
						<div class="text-xl font-black {view.summary?.hasActiveMembership ? 'text-green-300' : 'text-gray-500'}">
							{view.summary?.hasActiveMembership ? fmtDate(view.summary.membershipValidTo) : 'žádná'}
						</div>
					</div>
					<div class="rounded-xl bg-gray-900 p-2.5">
						<div class="text-[10px] text-gray-400 uppercase">Zbývá vstupů</div>
						<div class="text-xl font-black {(view.summary?.remainingEntries ?? 0) > 0 ? 'text-green-300' : 'text-gray-500'}">{view.summary?.remainingEntries ?? 0}</div>
					</div>
				</div>
				{#if view.status === 'active' && view.source}
					<div class="text-xs text-gray-400">Dovnitř přes: {view.source === 'EntryPass' ? 'vstupy' : 'permici'} · platí do {fmtDate(view.validTo)}</div>
				{/if}

				{#if open.length}
					<div class="rounded-xl border border-yellow-700 bg-gray-900 p-2.5">
						<div class="mb-1 text-[10px] text-yellow-400 uppercase">Nezaplacené platby</div>
						{#each open as o (o.vs)}
							<div class="flex items-center justify-between gap-2 py-1 text-sm">
								<div>
									<div>{o.product} · <b>{o.expectedAmount - o.paidAmount} Kč</b></div>
									<div class="font-mono text-xs text-gray-500">VS {o.vs} · {fmtDate(o.createdAt)}</div>
								</div>
								<button class="btn bg-yellow-700 px-3 py-1.5 text-sm" onclick={() => ((resumeVs = o.vs), (screen = 'sell'))}>QR</button>
							</div>
						{/each}
					</div>
				{/if}

				{#if view.passes?.length}
					<div class="rounded-xl bg-gray-900 p-2.5">
						<div class="mb-1 text-[10px] text-gray-400 uppercase">Aktivní vstupovky</div>
						{#each view.passes as p (p.id)}
							<div class="flex justify-between text-sm"><span>{p.remainingEntries} / {p.totalEntries} vstupů</span><span class="text-gray-500">{fmtDate(p.purchasedAt)}</span></div>
						{/each}
					</div>
				{/if}

				<div class="rounded-xl bg-gray-900 p-2.5">
					<div class="mb-1 text-[10px] text-gray-400 uppercase">Poslední vstupy do fitka</div>
					{#each view.recent ?? [] as r}
						<div class="flex justify-between text-sm">
							<span class={r.ok ? 'text-green-300' : 'text-red-300'}>{r.ok ? '✓' : '✗'} {fmtDateTime(r.at)}</span>
							<span class="text-gray-500">{r.reason ?? ''}</span>
						</div>
					{:else}
						<div class="text-sm text-gray-500">žádné v posledních záznamech</div>
					{/each}
				</div>

				{#if past.length}
					<div class="rounded-xl bg-gray-900 p-2.5">
						<div class="mb-1 text-[10px] text-gray-400 uppercase">Poslední nákupy</div>
						{#each past as o (o.vs)}
							<div class="flex justify-between text-sm"><span>{o.product}</span><span class="text-gray-500">{o.paidAmount} Kč · {fmtDate(o.createdAt)}</span></div>
						{/each}
					</div>
				{/if}
				{#if ordersNote}<div class="text-xs text-orange-300">{ordersNote}</div>{/if}
			{:else}
				<div class="rounded-xl bg-gray-900 p-3 text-center">
					<div class="font-mono text-2xl">{view.hex}</div>
					<div class="mt-2 text-sm text-gray-400">
						{view.status === 'unassigned'
							? 'Tuhle kartu nikdo nemá. Nové členy a karty zakládej na gym webu.'
							: 'Karta je v systému, ale ještě nevím čí – seznam karet se sestavuje, zkus to za pár minut.'}
					</div>
				</div>
			{/if}
		</div>
		<div class="grid grid-cols-2 gap-2 p-2.5">
			<button class="btn bg-gray-800" onclick={onclose}>Zavřít (0)</button>
			<button class="btn bg-green-700" disabled={!view.customer} onclick={() => ((resumeVs = null), (screen = 'sell'))}>Prodloužit (1)</button>
		</div>
	{/if}
</div>
