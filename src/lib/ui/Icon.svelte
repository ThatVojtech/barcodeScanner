<script lang="ts" module>
	// Line icons of the scanner UI, drawn on a 24 px grid (stroke only, colour = currentColor) – same hand as home/HomeIcon.
	const PATHS = {
		back: '<path d="m15 5-7 7 7 7"/>',
		chev: '<path d="m9 5 7 7-7 7"/>',
		print: '<path d="M7 8V3.5h10V8"/><rect x="3.5" y="8" width="17" height="8.5" rx="2"/><path d="M7 13.5h10v7H7z"/>',
		phone: '<path d="M5 4h4l1.5 4.5-2.3 1.6a11 11 0 0 0 5.7 5.7l1.6-2.3L20 15v4a1.5 1.5 0 0 1-1.6 1.5A15.5 15.5 0 0 1 3.5 5.6 1.5 1.5 0 0 1 5 4z"/>',
		truck: '<path d="M2.5 6.5h11v10h-11zM13.5 9.5h4l4 4v3h-8"/><circle cx="7" cy="17.5" r="2"/><circle cx="17.5" cy="17.5" r="2"/>',
		box: '<path d="M3.5 8 12 3.5 20.5 8v8L12 20.5 3.5 16z"/><path d="M3.5 8 12 12.5 20.5 8M12 12.5v8"/>',
		user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/>',
		card: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M3 10.5h18M7 14.5h3"/>',
		search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/>',
		sync: '<path d="M19.5 10.5a7.6 7.6 0 0 0-14-3M5 4v4h4"/><path d="M4.5 13.5a7.6 7.6 0 0 0 14 3M19 20v-4h-4"/>',
		check: '<path d="m4.5 12.5 5 5 10-11"/>',
		dots: '<circle cx="5.5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18.5" cy="12" r="1.3"/>',
		pin: '<path d="M12 21s6.5-6.2 6.5-11a6.5 6.5 0 0 0-13 0c0 4.8 6.5 11 6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
		swap: '<path d="M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4"/>',
		trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5"/>',
		undo: '<path d="M8 5 3.5 9.5 8 14"/><path d="M3.5 9.5H14a5.5 5.5 0 0 1 0 11h-3"/>',
		edit: '<path d="M4 20h4L19.5 8.5l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
		store: '<path d="M4.5 10.5V20h15v-9.5M3 10l2-6h14l2 6M10 20v-5h4v5"/><path d="M3 10a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0"/>',
		tag: '<path d="M3.5 12.5V4.5h8l9 9-8 8z"/><circle cx="8" cy="9" r="1.3"/>',
		warn: '<path d="M12 4 21 19.5H3z"/><path d="M12 10v4.5M12 17v.4"/>',
		ban: '<circle cx="12" cy="12" r="8.5"/><path d="m6 6 12 12"/>',
		clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5.5l3.5 2"/>',
		close: '<path d="m6 6 12 12M18 6 6 18"/>',
		reset: '<path d="M5 4v5h5"/><path d="M5.5 9a7.5 7.5 0 1 1-1 5"/>',
		scan: '<path d="M4 8V5h3M17 5h3v3M20 16v3h-3M7 19H4v-3"/><path d="M8 9v6M11 9v6M14 9v6M16.5 9v6"/>',
		doc: '<path d="M6 3.5h9l4 4v13H6z"/><path d="M15 3.5v4h4M9 12h7M9 16h4.5"/>',
		lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
		home: '<path d="M4 11 12 4l8 7v9h-5.5v-5.5h-5V20H4z"/>',
		hourglass: '<path d="M6.5 3.5h11M6.5 20.5h11M7.5 3.5c0 5 9 5.5 9 8.5s-9 3.5-9 8.5M16.5 3.5c0 5-9 5.5-9 8.5s9 3.5 9 8.5"/>'
	} as const;
	export type IconName = keyof typeof PATHS;
</script>

<script lang="ts">
	let { name, size, stroke }: { name: IconName; size?: number; stroke?: number } = $props();
</script>

<!-- size / stroke come from the .ui .i rules of ui.css unless given -->
<svg class="i" viewBox="0 0 24 24" aria-hidden="true" style:width={size ? `${size}px` : undefined} style:height={size ? `${size}px` : undefined} style:stroke-width={stroke}>
	<!-- eslint-disable-next-line svelte/no-at-html-tags -- fixed strings from PATHS above -->
	{@html PATHS[name]}
</svg>
