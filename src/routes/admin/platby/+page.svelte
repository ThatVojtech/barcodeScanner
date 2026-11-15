<script lang="ts">
	import { enhance } from '$app/forms';
	let { data, form } = $props();
</script>

<svelte:head><title>Platební terminál – WMS Admin</title></svelte:head>

<div class="flex flex-col gap-4 text-sm">
	<div>
		<h1 class="text-2xl font-black">Platební terminál</h1>
		<p class="text-xs text-gray-400">Comgate terminál – test bez objednávky, storno, uzávěrka.</p>
	</div>
	{#if form?.error}<div class="rounded-lg bg-red-900/60 px-3 py-2 font-bold text-red-200">{form.error}</div>{/if}
	{#if form?.success}<div class="rounded-lg bg-emerald-900/60 px-3 py-2 font-bold text-emerald-200">{form.success}</div>{/if}
	<!-- Comgate card terminal: test without any order -->
	<section class="flex flex-col gap-2 rounded-2xl bg-gray-900 p-4">
		<h2 class="text-lg font-black">Platební terminál Comgate</h2>
		{#if !data.comgate.enabled}
			<p class="text-xs text-gray-400">
				Není nastavený. Do <span class="font-mono">.env</span> na Macu doplň
				<span class="font-mono">COMGATE_TERMINAL_LOGIN</span> a <span class="font-mono">COMGATE_TERMINAL_SECRET</span> (z portálu Comgate → Platební
				terminály) a restartuj server.
			</p>
		{:else}
			<p class="text-xs text-gray-400">
				Test bez objednávky – do Pohody se nic nezapisuje. Testovací platbu zaplať na terminálu kartou, pak ji můžeš stornovat (jen do uzávěrky).
			</p>
			<div class="flex flex-wrap items-center gap-2">
				<form method="POST" action="?/cgState" use:enhance>
					<button class="btn bg-gray-700 px-3 py-1.5 text-xs">Stav terminálu</button>
				</form>
				<form method="POST" action="?/cgPay" use:enhance class="flex items-center gap-1">
					<input name="amount" value="1" inputmode="decimal" class="inp w-20 py-1 text-xs" />
					<span class="text-xs text-gray-400">Kč</span>
					<button class="btn bg-indigo-600 px-3 py-1.5 text-xs">Poslat testovací platbu</button>
				</form>
				<form method="POST" action="?/cgClosing" use:enhance onsubmit={(e) => { if (!confirm('Udělat uzávěrku terminálu? Po ní už nejde platby stornovat, jen vracet.')) e.preventDefault(); }}>
					<button class="btn bg-gray-700 px-3 py-1.5 text-xs">Uzávěrka</button>
				</form>
			</div>
			{#if data.comgate.payments.length}
				<div class="overflow-x-auto">
					<table class="w-full text-left text-xs">
						<thead class="text-gray-400">
							<tr><th class="py-1">Čas</th><th>Číslo</th><th>Částka</th><th>Stav</th><th>Karta</th><th></th></tr>
						</thead>
						<tbody>
							{#each data.comgate.payments as p (p.id)}
								<tr class="border-t border-gray-800">
									<td class="py-1 pr-2 whitespace-nowrap">{p.time}</td>
									<td class="pr-2 font-mono">{p.refId}<div class="text-[10px] text-gray-500">{p.transId ?? '—'}</div></td>
									<td class="pr-2 whitespace-nowrap">{p.amount} Kč</td>
									<td class="pr-2 font-bold {p.status === 'PAID' && !p.reversed ? 'text-emerald-300' : p.status === 'PENDING' || p.status === 'STARTING' ? 'text-amber-300' : 'text-gray-400'}">
										{p.status}{p.reversed ? ' · storno' : ''}
										{#if p.error}<div class="text-[10px] font-normal text-red-300">{p.error}</div>{/if}
									</td>
									<td class="pr-2 font-mono">{p.cardNumber ?? ''}</td>
									<td class="flex gap-1 py-1">
										{#if p.transId}
											<form method="POST" action="?/cgRefresh" use:enhance>
												<input type="hidden" name="id" value={p.id} />
												<button class="btn bg-gray-700 px-2 py-1 text-[11px]">Zjistit stav</button>
											</form>
										{/if}
										{#if p.status === 'PAID' && !p.reversed}
											<form method="POST" action="?/cgReverse" use:enhance onsubmit={(e) => { if (!confirm(`Stornovat platbu ${p.amount} Kč?`)) e.preventDefault(); }}>
												<input type="hidden" name="id" value={p.id} />
												<button class="btn bg-red-800 px-2 py-1 text-[11px]">Storno</button>
											</form>
										{/if}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		{/if}
	</section>
</div>
