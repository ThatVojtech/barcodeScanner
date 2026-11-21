<script lang="ts">
	import { goto } from '$app/navigation';
	let { data } = $props();

	const NAMES: Record<string, string> = {
		'/': 'Hlavní menu',
		'/picking': 'Vychystávání – seznam',
		'/picking/[id]': 'Vychystávání – objednávka',
		'/pos': 'Pokladna',
		'/receiving': 'Příjemky',
		'/lookup': 'Info & EANy',
		'/pozice': 'Mapa skladu & pozice',
		'/tisk-objednavek': 'Tisk objednávek',
		'/faktury': 'Faktury',
		'/zasilky': 'Kde je zásilka?',
		'/sync': 'Synchronizace Pohoda',
		'/bank': 'Pohyby na účtu',
		'/gym': 'Fitko',
		'/missing-ean': 'Kontroly: bez EANu',
		'/suspicious-ean': 'Kontroly: podezřelé EANy',
		'/ean-diff': 'Kontroly: EAN jiný než e-shop',
		'/suspicious-price': 'Kontroly: podezřelé nákupky',
		'/price-diff': 'Kontroly: rozdíly cen'
	};
	const name = (p: string | null) => (p ? (NAMES[p] ?? p) : '–');
	const VIA: Record<string, string> = { key: 'klávesou', tap: 'ťuknutím', scan: 'skenem', back: 'zpět', auto: 'samo' };

	let op = $state<string>('');
	let fromHome = $state(false);
	const ops = $derived([...new Set(data.rows.map((r) => r.op ?? '?'))].sort());
	const rows = $derived(data.rows.filter((r) => (!op || (r.op ?? '?') === op) && (!fromHome || r.from === '/') && r.via !== 'back'));
	const screens = $derived.by(() => {
		const m = new Map<string, { n: number; via: Record<string, number> }>();
		for (const r of rows) {
			const s = m.get(r.path) ?? { n: 0, via: {} };
			s.n += r.n;
			s.via[r.via] = (s.via[r.via] ?? 0) + r.n;
			m.set(r.path, s);
		}
		return [...m].sort((a, b) => b[1].n - a[1].n);
	});
	const total = $derived(screens.reduce((s, [, x]) => s + x.n, 0));
	const max = $derived(Math.max(1, ...screens.map(([, x]) => x.n)));
	const byOp = $derived.by(() => {
		const m = new Map<string, number>();
		for (const r of data.rows) if (r.via !== 'back') m.set(r.op ?? '?', (m.get(r.op ?? '?') ?? 0) + r.n);
		return m;
	});
	const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' }) : '');
</script>

<div class="flex flex-col gap-4 p-4">
	<div>
		<h1 class="text-2xl font-black">📊 Používání čtečky</h1>
		<p class="text-sm text-gray-400">
			Kolikrát kdo otevřel kterou obrazovku a jak (klávesou, ťuknutím nebo skenem). Podle toho se dá doladit hlavní menu.
			{#if data.trackingSince}Měří se od {fmt(data.trackingSince)}.{:else}Zatím nic nezaznamenáno – začne se měřit hned, jak se na čtečkách začne klikat.{/if}
		</p>
	</div>

	<div class="flex flex-wrap items-center gap-2">
		{#each [7, 14, 30, 90] as d (d)}
			<button class="rounded-lg px-3 py-1.5 text-sm font-bold {data.days === d ? 'bg-sky-600' : 'bg-gray-800 text-gray-300'}" onclick={() => goto(`?dni=${d}`, { keepFocus: true })}
				>{d} dní</button
			>
		{/each}
		<span class="mx-2 h-6 w-px bg-gray-700"></span>
		<button class="rounded-lg px-3 py-1.5 text-sm font-bold {!op ? 'bg-emerald-600' : 'bg-gray-800 text-gray-300'}" onclick={() => (op = '')}>Všichni</button>
		{#each ops as o (o)}
			<button class="rounded-lg px-3 py-1.5 text-sm font-bold {op === o ? 'bg-emerald-600' : 'bg-gray-800 text-gray-300'}" onclick={() => (op = o)}
				>{o} <span class="text-xs opacity-70">{byOp.get(o) ?? 0}</span></button
			>
		{/each}
		<label class="ml-2 flex items-center gap-2 text-sm text-gray-300"><input type="checkbox" bind:checked={fromHome} /> jen z hlavního menu</label>
	</div>

	<div class="overflow-x-auto rounded-xl border border-gray-800 bg-gray-900">
		<table class="w-full text-sm">
			<thead class="text-left text-xs text-gray-400">
				<tr><th class="p-2">Obrazovka</th><th class="p-2 text-right">Otevřeno</th><th class="w-1/3 p-2"></th><th class="p-2">Jak</th></tr>
			</thead>
			<tbody>
				{#each screens as [p, s] (p)}
					<tr class="border-t border-gray-800">
						<td class="p-2 font-bold">{name(p)}</td>
						<td class="p-2 text-right font-mono">{s.n}<span class="ml-1 text-xs text-gray-500">{Math.round((s.n / Math.max(1, total)) * 100)} %</span></td>
						<td class="p-2"><div class="h-2.5 rounded bg-sky-500" style="width: {(s.n / max) * 100}%"></div></td>
						<td class="p-2 text-xs text-gray-400">{Object.entries(s.via).sort((a, b) => b[1] - a[1]).map(([v, n]) => `${VIA[v] ?? v} ${n}`).join(' · ')}</td>
					</tr>
				{:else}
					<tr><td colspan="4" class="p-6 text-center text-gray-500">Za vybrané období nic</td></tr>
				{/each}
			</tbody>
		</table>
	</div>
</div>
