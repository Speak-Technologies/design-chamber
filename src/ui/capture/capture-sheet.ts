// "Capture a web page" (documentation/specs/phase-3-technical.md AD-17, phase-3-ways-out.md item 14). It opens inside
// the References drawer instead of over it: a dialog on top of a sheet would be a modal from a modal. The person types an
// address; `POST /capture-check` says go, ask first (a page on this computer) or refuse; then an export job of kind
// `capture` runs in the service's own capture browser and the picture lands in References.
//
// States: the form, checking, the localhost question, running (with Cancel), done, failed. A failure keeps the address
// and the size so one press tries again. The service checks everything again; nothing here decides what is safe.

import type { Viewport } from '../../shared/types.ts';
import { toServiceError } from '../../guest/service-client.ts';
import { client } from '../guest.ts';
import { createScope, errorText, h, replace } from '../components/dom.ts';
import { bannerWithActions, btn, type BtnHandle } from '../components/kit.ts';
import { afterCheck, CAPTURE_COPY, captureLine, normalizeAddress, sizeOptions, type CaptureLine, type SizeChoice } from '../model/capture-model.ts';
import { cancelExport, markSeen, recheck, startExport, trackedJob, watchExports } from '../export/export-jobs.ts';
import type { TrackedState } from '../model/export-sheet-model.ts';

export type CaptureOptions = {
  slug: string;
  viewports: () => readonly Viewport[];
  /** A capture was saved: the job's start time (service clock), so the caller can name every picture it made, and the first name. */
  onAdded: (since: string, firstName: string | null) => void;
  /** The drawer shows "Show references" after a capture; this is its action. */
  onShowList: () => void;
  /** Opened or closed, or the job moved on: the drawer repaints what depends on it (the disabled Add button). */
  onChange: () => void;
};

export type CaptureHandle = {
  el: HTMLElement;
  open: () => void;
  close: () => void;
  isOpen: () => boolean;
  /** True while a capture is queued or running. */
  busy: () => boolean;
  dispose: () => void;
};

/** The capture each design started in this window, so a closed drawer can still say how it went. */
const started = new Map<string, { id: string; address: string; allowLoopback: boolean }>();
export const captureStartedFor = (slug: string): { id: string; address: string; allowLoopback: boolean; tracked: TrackedState } | null => {
  const known = started.get(slug);
  const tracked = known ? trackedJob(known.id) : null;
  return known && tracked ? { ...known, tracked } : null;
};

type Step = 'form' | 'checking' | 'ask' | 'job';

export const mountCapture = (options: CaptureOptions): CaptureHandle => {
  const { slug } = options;
  const scope = createScope();
  let open = false;
  let step: Step = 'form';
  let address = '';
  let sizes: SizeChoice = 'default';
  let problem: string | null = null;
  let jobId: string | null = null;
  let checkToken = 0;
  let disposed = false;
  /** The saved picture of the current job has been reported to the drawer. */
  let reported = false;

  const input = h('input', {
    type: 'url',
    class: 'oc-sdk oc-sdk-input dc-cap-input',
    id: `dc-cap-${slug}`,
    placeholder: CAPTURE_COPY.placeholder,
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: false,
    inputmode: 'url',
    'aria-describedby': `dc-cap-help-${slug} dc-cap-problem-${slug}`,
  });
  const help = h('p', { class: 'dc-cap-help', id: `dc-cap-help-${slug}` }, CAPTURE_COPY.help);
  const problemEl = h('p', { class: 'dc-form-error dc-cap-problem', id: `dc-cap-problem-${slug}`, role: 'alert', hidden: true });
  const sizesHost = h('fieldset', { class: 'dc-export-field dc-cap-sizes', 'data-look': 'rows', hidden: true });
  const state = h('div', { class: 'dc-cap-state', 'aria-live': 'polite' });
  const form = h('form', { class: 'dc-cap-form', novalidate: true }, h('label', { class: 'oc-sdk-field-label', for: `dc-cap-${slug}` }, CAPTURE_COPY.addressLabel), input, help, problemEl, sizesHost);
  const lede = h('p', { class: 'dc-cap-lede' }, CAPTURE_COPY.lede);
  const go = btn({ label: CAPTURE_COPY.start, variant: 'default', size: 'sm', emphasis: 'primary', onClick: () => void check() });
  const close = btn({ label: CAPTURE_COPY.close, variant: 'ghost', size: 'sm', onClick: () => api.close() });
  const actions = h('div', { class: 'dc-cap-actions' }, close.el, go.el);
  const el = h('section', { class: 'dc-cap', hidden: true, 'aria-label': CAPTURE_COPY.title }, h('h3', { class: 'dc-cap-title' }, CAPTURE_COPY.title), lede, form, state, actions);

  const sizeChoices = (): ReturnType<typeof sizeOptions> => sizeOptions(options.viewports());

  const paintSizes = (): void => {
    const choices = sizeChoices();
    sizesHost.hidden = choices === null || step !== 'form';
    if (choices === null) return;
    if (!choices.some((choice) => choice.value === sizes)) sizes = 'default';
    const rows = choices.map((choice) => {
      const id = `dc-cap-size-${slug}-${choice.value}`;
      const radio = h('input', { type: 'radio', class: 'dc-export-radio', name: `dc-cap-size-${slug}`, id, value: choice.value, checked: choice.value === sizes });
      radio.addEventListener('change', () => {
        if (radio.checked) sizes = choice.value;
      });
      return h(
        'label',
        { class: 'dc-export-option', for: id, 'data-on': choice.value === sizes ? 'true' : 'false' },
        radio,
        h('span', { class: 'dc-export-option-text' }, h('span', { class: 'dc-export-option-label' }, choice.label), choice.hint ? h('span', { class: 'dc-export-option-hint' }, choice.hint) : null),
      );
    });
    replace(sizesHost, h('legend', { class: 'oc-sdk-field-label' }, CAPTURE_COPY.sizeLabel), h('div', { class: 'dc-export-options' }, ...rows));
  };

  const say = (text: string | null): void => {
    problem = text;
    problemEl.textContent = text ?? '';
    problemEl.hidden = text === null;
    if (text === null) input.removeAttribute('aria-invalid');
    else input.setAttribute('aria-invalid', 'true');
  };

  // While a capture runs the sheet only hides (it carries on in the notice); otherwise it closes.
  const paintClose = (): void => {
    const running = step === 'job' && jobId !== null && ['queued', 'running'].includes(trackedJob(jobId)?.job.state ?? '');
    close.set({ label: running ? 'Hide' : CAPTURE_COPY.close });
  };

  /** What the job panel is made of, kept so a poll updates the words and the bar where they stand and never rebuilds the panel. */
  let jobDom: { key: string; title: HTMLElement | null; body: HTMLElement | null; bar: HTMLElement | null; fill: HTMLElement | null; cancel: BtnHandle | null } | null = null;

  const paintBar = (dom: NonNullable<typeof jobDom>, line: CaptureLine): void => {
    if (dom.bar === null || dom.fill === null) return;
    // Nothing done yet: the bar moves by itself, so a slow start never looks stuck. After that it is a measure.
    dom.bar.dataset.indeterminate = line.waiting ? 'true' : 'false';
    if (line.waiting) dom.bar.removeAttribute('aria-valuenow');
    else dom.bar.setAttribute('aria-valuenow', String(Math.round((line.progress ?? 0) * 100)));
    dom.fill.style.transform = line.waiting ? '' : `scaleX(${line.progress ?? 0})`;
  };

  const paintJob = (): void => {
    const tracked = jobId === null ? null : trackedJob(jobId);
    if (tracked === null) {
      jobDom = null;
      replace(state);
      return;
    }
    const line = captureLine(tracked, address);
    const finished = tracked.job.state === 'done' || tracked.job.state === 'failed' || tracked.job.state === 'cancelled' || tracked.lost;
    const showBar = line.progress !== null || line.waiting;
    // What changes the panel's shape. The title, the "Picture 2 of 3" line, the bar and Cancel's state move in place.
    const key = JSON.stringify([jobId, tracked.job.state, tracked.lost, tracked.silent, line.tone, line.actions, showBar, line.body === null, finished ? [line.title, line.body] : null]);
    if (jobDom === null || jobDom.key !== key || !state.contains(jobDom.title)) {
      const hadFocus = state.contains(document.activeElement);
      let cancel: BtnHandle | null = null;
      const buttons = line.actions.map((action) => {
        switch (action) {
          case 'cancel':
            cancel = btn({ label: CAPTURE_COPY.stop, variant: 'outline', size: 'xs', disabled: tracked.cancelling, onClick: () => void stop() });
            return cancel.el;
          case 'recheck':
            return btn({ label: 'Check again', variant: 'outline', size: 'xs', onClick: () => recheck(tracked.job.id) }).el;
          case 'open':
            return btn({ label: 'Show references', variant: 'outline', size: 'xs', onClick: () => options.onShowList() }).el;
          case 'retry':
            return btn({ label: CAPTURE_COPY.retry, variant: 'outline', size: 'xs', onClick: () => void retry() }).el;
          case 'again':
            return btn({ label: tracked.job.state === 'failed' || tracked.lost ? CAPTURE_COPY.changeAddress : CAPTURE_COPY.again, variant: 'ghost', size: 'xs', onClick: () => again() }).el;
        }
      });
      const wrap = h('div', { class: 'dc-banner' }, ...bannerWithActions(line.tone === 'info' ? 'info' : line.tone, line.title, line.body === null ? [] : [line.body], buttons));
      const fill = showBar ? h('span') : null;
      const bar = fill === null ? null : h('div', { class: 'dc-refs-bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-label': 'Capture progress' }, fill);
      replace(state, h('div', { class: 'dc-refs-job' }, wrap, bar));
      jobDom = { key, title: wrap.querySelector<HTMLElement>('.oc-sdk-banner-title'), body: wrap.querySelector<HTMLElement>('.oc-sdk-banner-body'), bar, fill, cancel };
      if (hadFocus) buttons.find((node) => !(node instanceof HTMLButtonElement && node.disabled))?.focus({ preventScroll: true });
    } else {
      const { title, body, cancel } = jobDom;
      if (title && title.textContent !== line.title) title.textContent = line.title;
      if (body && line.body !== null && body.textContent !== line.body) body.textContent = line.body;
      cancel?.set({ label: CAPTURE_COPY.stop, disabled: tracked.cancelling });
    }
    paintBar(jobDom, line);
    paintClose();
    if (finished && tracked.job.state === 'done') {
      markSeen(tracked.job.id);
    }
  };

  const paint = (): void => {
    form.hidden = step === 'job';
    lede.hidden = step === 'job';
    go.el.hidden = step === 'job';
    go.set({ label: step === 'ask' ? CAPTURE_COPY.confirmYes : CAPTURE_COPY.start, loading: step === 'checking', disabled: false });
    input.disabled = step === 'checking' || step === 'ask';
    paintSizes();
    if (step === 'ask') {
      const cancel = btn({ label: CAPTURE_COPY.cancel, variant: 'ghost', size: 'xs', onClick: () => leaveAsk() });
      replace(state, h('div', { class: 'dc-banner' }, ...bannerWithActions('warning', CAPTURE_COPY.confirmLocal, [], [cancel.el])));
    } else if (step === 'checking') {
      replace(state, h('p', { class: 'dc-cap-checking', role: 'status' }, CAPTURE_COPY.checking));
    } else if (step === 'job') paintJob();
    else replace(state);
    if (step !== 'job') jobDom = null;
    paintClose();
    options.onChange();
  };

  const leaveAsk = (): void => {
    step = 'form';
    paint();
    input.focus();
  };

  const again = (): void => {
    jobId = null;
    step = 'form';
    say(null);
    paint();
    input.focus();
    input.select();
  };

  let pending: string | null = null;
  /** What the last capture was started with, so Try again runs the same address and size without the form. */
  let lastStart: { url: string; allowLoopback: boolean } | null = null;

  const retry = async (): Promise<void> => {
    if (lastStart === null) {
      again();
      return;
    }
    await begin(lastStart.url, lastStart.allowLoopback);
  };

  const begin = async (url: string, allowLoopback: boolean): Promise<void> => {
    step = 'checking';
    paint();
    try {
      const job = await startExport({ kind: 'capture', slug, options: { url, allowLoopback, sizes } });
      if (disposed) return;
      lastStart = { url, allowLoopback };
      // A new job reports its own saved picture; the last one's flag must not hide it.
      reported = false;
      jobId = job.id;
      started.set(slug, { id: job.id, address: url, allowLoopback });
      step = 'job';
      say(null);
      paint();
    } catch (error) {
      if (disposed) return;
      step = 'form';
      say(`Couldn’t start the capture. ${errorText(toServiceError(error))}`);
      paint();
      input.focus();
    }
  };

  const check = async (): Promise<void> => {
    if (step === 'checking' || step === 'job') return;
    if (step === 'ask' && pending !== null) {
      await begin(pending, true);
      return;
    }
    address = input.value;
    const normal = normalizeAddress(address);
    if (!normal.ok) {
      say(normal.message);
      input.focus();
      return;
    }
    say(null);
    checkToken += 1;
    const mine = checkToken;
    step = 'checking';
    paint();
    try {
      const answer = await client.call('POST /capture-check', { body: { url: normal.url } });
      if (disposed || mine !== checkToken) return;
      const next = afterCheck(answer);
      if (next.step === 'refuse') {
        step = 'form';
        say(next.message);
        paint();
        input.focus();
        return;
      }
      address = answer.url;
      pending = answer.url;
      if (next.step === 'ask') {
        step = 'ask';
        paint();
        go.el.focus();
        return;
      }
      await begin(answer.url, false);
    } catch (error) {
      if (disposed || mine !== checkToken) return;
      step = 'form';
      say(`${CAPTURE_COPY.noService} ${errorText(toServiceError(error))}`);
      paint();
      input.focus();
    }
  };

  const stop = async (): Promise<void> => {
    if (jobId === null) return;
    try {
      await cancelExport(jobId);
    } catch (error) {
      say(`Couldn’t cancel. ${errorText(toServiceError(error))}`);
    }
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void check();
  });
  input.addEventListener('input', () => {
    if (problem !== null) say(null);
  });

  // The job moves on: the tracker polls; this repaints and reports a saved picture once.
  scope.add(
    watchExports(slug, () => {
      if (disposed || jobId === null) return;
      const tracked = trackedJob(jobId);
      if (tracked === null) return;
      if (step === 'job') paintJob();
      if (tracked.job.state === 'done' && !reported) {
        reported = true;
        options.onAdded(tracked.job.started, tracked.job.result?.path ?? null);
      }
      options.onChange();
    }),
  );
  scope.add(() => {
    disposed = true;
  });

  const api: CaptureHandle = {
    el,
    open: () => {
      open = true;
      el.hidden = false;
      // A capture already running here is shown, not a blank form.
      const running = captureStartedFor(slug);
      if (running !== null && jobId === null) {
        jobId = running.id;
        address = running.address;
        input.value = running.address;
        lastStart = { url: running.address, allowLoopback: running.allowLoopback };
        step = 'job';
        reported = running.tracked.job.state === 'done';
      }
      paint();
      if (step === 'form') input.focus();
    },
    close: () => {
      open = false;
      el.hidden = true;
      options.onChange();
    },
    isOpen: () => open,
    busy: () => {
      const tracked = jobId === null ? null : trackedJob(jobId);
      return tracked !== null && (tracked.job.state === 'running' || tracked.job.state === 'queued') && !tracked.lost;
    },
    dispose: scope.dispose,
  };
  return api;
};
