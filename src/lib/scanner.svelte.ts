import { ui } from './feedback.svelte';
import { ask } from './askLocation.svelte';

type Opts = {
	/** Called with full barcode (fast key sequence terminated by Enter) */
	onScan: (code: string) => void;
	/** Called for single manual key presses (HW keypad: 1-9, *, F1-F4, Enter...) after it is clear it is not a scan */
	onKey?: (key: string) => void;
	/** Return false to pause the listener (e.g. when a modal is open) */
	enabled?: () => boolean;
	maxInterval?: number;
	minLength?: number;
	/** this listener belongs to a full-screen window itself, keep listening while it is open */
	overlay?: boolean;
};

const IGNORED_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'NumLock', 'Unidentified']);

/**
 * Global keyboard-wedge listener (Chainway PDA). Works without focus in an input.
 * Must be called during component initialisation.
 */
export function useBarcodeScanner(opts: Opts) {
	const maxInterval = opts.maxInterval ?? 50;
	const minLength = opts.minLength ?? 4;

	$effect(() => {
		let buf = '';
		let last = 0;
		let timer: ReturnType<typeof setTimeout> | undefined;

		const typing = (t: EventTarget | null) =>
			t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);

		const handler = (e: KeyboardEvent) => {
			if (ui.alert || ui.locked || ((ui.overlay || ask.value) && !opts.overlay) || (opts.enabled && !opts.enabled())) return;
			if (typing(e.target)) return; // user typing manually -> leave it alone
			if (IGNORED_KEYS.has(e.key)) return;
			// GS1 group separator (ASCII 29) – keyboard wedges usually type it as Ctrl+]
			const gs = e.ctrlKey && (e.key === ']' || e.code === 'BracketRight');

			const now = performance.now();
			const fast = now - last < maxInterval;
			last = now;

			if (e.key === 'Enter') {
				clearTimeout(timer);
				const code = buf;
				buf = '';
				e.preventDefault();
				if (code.length >= minLength && fast) opts.onScan(code);
				else if (!code) opts.onKey?.('Enter');
				return;
			}
			// Function / navigation keys (F1..F12, Backspace, etc.) are never part of an EAN barcode
			if (e.key.length > 1 && !gs) {
				clearTimeout(timer);
				buf = '';
				e.preventDefault();
				opts.onKey?.(e.key);
				return;
			}
			e.preventDefault();
			if (!fast) buf = '';
			buf += gs ? '\u001d' : e.key;
			clearTimeout(timer);
			// if nothing follows quickly, it was a manual key press
			timer = setTimeout(() => {
				if (buf.length === 1) opts.onKey?.(buf);
				buf = '';
			}, maxInterval + 30);
		};
		window.addEventListener('keydown', handler);
		return () => {
			clearTimeout(timer);
			window.removeEventListener('keydown', handler);
		};
	});
}
