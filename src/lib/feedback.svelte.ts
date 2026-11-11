/** Audio (Web Audio API) + haptic + visual feedback, shared UI state */
/** overlay: a full-screen window over every page (gym member) – page scanners pause meanwhile */
export const ui = $state({ flash: '' as '' | 'ok' | 'err', alert: '', alertAt: 0, locked: false, overlay: false });

let ctx: AudioContext | null = null;
export function unlockAudio() {
	ctx ??= new AudioContext();
	if (ctx.state === 'suspended') ctx.resume();
}
function tone(freq: number, start: number, dur: number, type: OscillatorType = 'square') {
	unlockAudio();
	const c = ctx!;
	const o = c.createOscillator();
	const g = c.createGain();
	o.type = type;
	o.frequency.value = freq;
	g.gain.value = 0.4;
	o.connect(g).connect(c.destination);
	const t = c.currentTime + start;
	o.start(t);
	o.stop(t + dur);
}

export function ok() {
	tone(1200, 0, 0.1);
	ui.flash = 'ok';
	setTimeout(() => (ui.flash = ''), 200);
}

/** Error sound + vibration only (no blocking alert) */
export function buzz() {
	tone(300, 0, 0.18);
	tone(300, 0.22, 0.18);
	navigator.vibrate?.([200, 100, 200]);
}

/** Error sound + vibration + red fullscreen alert that must be confirmed */
export function error(message: string) {
	buzz();
	ui.alert = message;
	ui.alertAt = Date.now();
}
