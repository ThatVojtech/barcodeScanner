<script lang="ts">
	import { enhance } from '$app/forms';
	let { data, form } = $props();
	let editId = $state<number | null>(null);
</script>

<svelte:head><title>Skladníci a zařízení – WMS Admin</title></svelte:head>

<div class="flex flex-col gap-4 text-sm">
	<div>
		<h1 class="text-2xl font-black">Skladníci a zařízení</h1>
		<p class="text-xs text-gray-400">Kdo se může přihlásit PINem a na kterých čtečkách aplikace běží.</p>
	</div>
	{#if form?.error}<div class="rounded-lg bg-red-900/60 px-3 py-2 font-bold text-red-200">{form.error}</div>{/if}
	{#if form?.success}<div class="rounded-lg bg-emerald-900/60 px-3 py-2 font-bold text-emerald-200">{form.success}</div>{/if}
	<!-- Operators -->
	<section class="flex flex-col gap-2 rounded-2xl bg-gray-900 p-4">
		<h2 class="text-lg font-black">Skladníci</h2>
		<p class="text-xs text-gray-400">
			PIN (3–8 číslic) je zároveň přihlášení – čtečka pustí skladníka hned, jak PIN rozpozná. Proto nesmí jeden PIN začínat jiným
			(např. 123 a 1234). Zkratka se zapisuje do Pohody.
		</p>
		<div class="overflow-x-auto">
			<table class="w-full text-left">
				<thead class="text-xs text-gray-400">
					<tr><th class="py-1">Jméno</th><th>Zkratka</th><th>PIN</th><th>Stav</th><th class="text-right">Akce</th></tr>
				</thead>
				<tbody>
					{#each data.operators as op (op.id)}
						<tr class="border-t border-gray-800 {op.active ? '' : 'opacity-50'}">
							<td class="py-1.5 font-bold">{op.name}</td>
							<td class="font-mono">{op.code}</td>
							<td class="font-mono">{op.pin ?? '(nastav znovu)'}</td>
							<td>{op.active ? 'aktivní' : 'deaktivován'}{op.canBank ? ' · 🏦 účet' : ''}</td>
							<td class="text-right">
								<button class="rounded bg-gray-800 px-2 py-1 text-xs" onclick={() => (editId = editId === op.id ? null : op.id)}>Upravit / PIN</button>
								<form method="POST" action="?/toggle" use:enhance class="inline">
									<input type="hidden" name="id" value={op.id} />
									<button class="rounded px-2 py-1 text-xs {op.active ? 'bg-rose-800' : 'bg-emerald-800'}">{op.active ? 'Deaktivovat' : 'Aktivovat'}</button>
								</form>
								<form method="POST" action="?/remove" use:enhance class="inline" title="Jen pro skladníky bez záznamů v logu">
									<input type="hidden" name="id" value={op.id} />
									<button class="rounded bg-gray-800 px-2 py-1 text-xs text-gray-400">Smazat</button>
								</form>
							</td>
						</tr>
						{#if editId === op.id}
							<tr>
								<td colspan="5" class="pb-2">
									<form method="POST" action="?/update" use:enhance={() => async ({ update, result }) => { await update(); if (result.type === 'success') editId = null; }} class="flex flex-wrap gap-2 rounded-lg bg-gray-950 p-2">
										<input type="hidden" name="id" value={op.id} />
										<input class="inp w-48 py-1 text-sm" name="name" placeholder="Jméno" value={op.name} />
										<input class="inp w-24 py-1 text-sm uppercase" name="code" placeholder="Zkratka" value={op.code} />
										<input class="inp w-36 py-1 text-sm" name="pin" placeholder="Nový PIN (nepovinné)" inputmode="numeric" autocomplete="off" />
										<label class="flex items-center gap-1 text-xs"><input type="checkbox" name="canBank" checked={op.canBank} /> Vidí pohyby na účtu</label>
										<button class="btn bg-emerald-600 px-3 py-1 text-xs">Uložit</button>
									</form>
								</td>
							</tr>
						{/if}
					{:else}
						<tr><td colspan="5" class="py-2 text-gray-500">Zatím žádní skladníci. Přidej prvního níže.</td></tr>
					{/each}
				</tbody>
			</table>
		</div>
		<form method="POST" action="?/create" use:enhance class="mt-1 flex flex-wrap gap-2">
			<input class="inp w-48 py-1 text-sm" name="name" placeholder="Jméno (Jan Novák)" required />
			<input class="inp w-24 py-1 text-sm uppercase" name="code" placeholder="JN" required />
			<input class="inp w-28 py-1 text-sm" name="pin" placeholder="PIN" inputmode="numeric" autocomplete="off" required />
			<label class="flex items-center gap-1 text-xs"><input type="checkbox" name="canBank" /> Vidí pohyby na účtu</label>
			<button class="btn bg-blue-700 px-3 py-1 text-xs">+ Přidat skladníka</button>
		</form>
	</section>

	<!-- Devices -->
	<section class="flex flex-col gap-2 rounded-2xl bg-gray-900 p-4">
		<h2 class="text-lg font-black">Zařízení</h2>
		<p class="text-xs text-gray-400">
			Aplikace běží jen na povolených zařízeních. Přidej zařízení, na PDA otevři aplikaci a zadej zobrazený kód (jednou, platí 30 min).
		</p>
		{#each data.devices as d (d.id)}
			<div class="flex flex-wrap items-center gap-2 border-t border-gray-800 py-1.5 text-xs {d.blocked ? 'opacity-50' : ''}">
				<span class="min-w-32 flex-1 font-bold">{d.name}</span>
				{#if d.blocked}
					<span class="text-rose-400">zablokováno</span>
				{:else if d.code}
					<span class="rounded bg-amber-500/20 px-2 py-0.5 font-mono text-base font-black text-amber-300">{d.code}</span>
					<span class="text-gray-400">platí do {d.codeUntil}</span>
				{:else if d.enrolled}
					<span class="text-emerald-400">povoleno</span>
				{:else}
					<span class="text-gray-400">kód vypršel</span>
				{/if}
				<span class="text-gray-500">{d.lastSeen ? `naposledy ${d.lastSeen}` : ''}</span>
				<form method="POST" action="?/deviceCallMode" use:enhance class="inline">
					<input type="hidden" name="id" value={d.id} />
					<button class="rounded px-2 py-1 {d.callMode === 'call' ? 'bg-sky-800' : 'bg-gray-800'}" title="Co udělá 📞 u objednávky">
						📞 {d.callMode === 'call' ? 'volá přímo' : 'QR kód'}
					</button>
				</form>
				<form method="POST" action="?/deviceRenew" use:enhance class="inline">
					<input type="hidden" name="id" value={d.id} /><button class="rounded bg-gray-800 px-2 py-1">Nový kód</button>
				</form>
				<form method="POST" action="?/deviceBlock" use:enhance class="inline">
					<input type="hidden" name="id" value={d.id} />
					<button class="rounded px-2 py-1 {d.blocked ? 'bg-emerald-800' : 'bg-rose-800'}">{d.blocked ? 'Odblokovat' : 'Zablokovat'}</button>
				</form>
				<form method="POST" action="?/deviceRemove" use:enhance class="inline">
					<input type="hidden" name="id" value={d.id} /><button class="rounded bg-gray-800 px-2 py-1 text-gray-400">Odebrat</button>
				</form>
			</div>
		{:else}
			<div class="text-xs text-amber-400">Zatím žádné zařízení – dokud nějaké nepřidáš, čtečky aplikaci neotevřou.</div>
		{/each}
		<form method="POST" action="?/deviceAdd" use:enhance class="mt-1 flex flex-wrap gap-2">
			<input class="inp w-48 py-1 text-sm" name="name" placeholder="Název (PDA 1, Pokladna…)" required />
			<button class="btn bg-blue-700 px-3 py-1 text-xs">+ Přidat zařízení</button>
		</form>
	</section>
</div>
