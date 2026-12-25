// Tiny DOM helpers. Text is always inserted as text, never as HTML.
export function h(tag, props, ...children) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el[k.toLowerCase()] = v;
    else if (k === 'class') el.className = `${el.className} ${v}`.trim();
    else if (k === 'style') el.style.cssText = v;
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false).map((c) => (c instanceof Node ? c : String(c))));
  return el;
}
export const button = (label, onClick, props = {}) => h('button', { ...props, type: 'button', onClick }, label);
export const primary = (label, onClick, props = {}) => button(label, onClick, { ...props, class: `primary ${props.class ?? ''}` });
export const card = (...children) => h('.card', null, children);
export const row = (...children) => h('.row', null, children);
export const spacer = () => h('.spacer');
export const muted = (...children) => h('.muted', null, children);
export const caption = (...children) => h('.caption', null, children);
export const title = (text, ...actions) => h('.title-row', null, h('h1', null, text), spacer(), actions);

export const select = (options, value, onChange) =>
  h('select', { onChange: (e) => onChange(options[e.target.selectedIndex][1]) },
    options.map(([label, v]) => h('option', { selected: v === value }, label)));
export const checkbox = (label, checked, onChange) =>
  h('label.check', null, h('input', { type: 'checkbox', checked, onChange: (e) => onChange(e.target.checked) }), label);
export const segmented = (options, value, onChange) =>
  h('.segmented', null, options.map(([label, v]) => button(label, () => onChange(v), { class: v === value ? 'on' : '' })));
export function stepper(label, value, min, max, onChange) {
  const set = (v) => onChange(Math.max(min, Math.min(max, v)));
  return h('.row.stepper', null, h('span', null, label), button('−', () => set(value - 1)), button('+', () => set(value + 1)));
}

// ----- Modal dialogs. `build` returns the content and is re-run by refresh(), so dialogs can hold state.
const stack = [];
export function openModal(build, { width = 600, onClose } = {}) {
  const box = h('.modal', { style: `width:${width}px` });
  const overlay = h('.overlay', null, box);
  const modal = {
    refresh() { const top = box.scrollTop; box.replaceChildren(...[build(modal)].flat(Infinity).filter(Boolean)); box.scrollTop = top; },
    close() {
      const i = stack.indexOf(modal);
      if (i < 0) return;
      stack.splice(i, 1);
      overlay.remove();
      onClose?.();
    },
  };
  stack.push(modal);
  document.getElementById('modals').append(overlay);
  modal.refresh();
  return modal;
}
export const closeAllModals = () => [...stack].forEach((m) => m.close());
export const modalOpen = () => stack.length > 0;
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') stack.at(-1)?.close(); });

/** A yes/no style dialog. actions: [label, handler, class] */
export function confirmDialog(heading, message, actions) {
  return openModal((m) => [
    h('h2', null, heading),
    message ? muted(message) : null,
    h('.row.end', null, actions.map(([label, fn, cls]) => button(label, () => { m.close(); fn?.(); }, { class: cls ?? '' }))),
  ], { width: 420 });
}
