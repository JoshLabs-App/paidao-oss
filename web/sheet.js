// The sheets that come up from below on the dark pages (the editor, 调色 on the camera page): a list
// of things to do, a question, a name to type. One per page at a time.
import { el } from './editor-panels.js';

export class Sheets {
  /** @param {HTMLElement} root the page they lie over */
  constructor(root) { this.root = root; this.up = null; }
  close() { this.up?.remove(); this.up = null; }

  /** @param {{title:string, note?:string, body?:Node|null, items?:object[], actions?:object[]}} o items = rows, actions = buttons: {label, act, …}; every one of them closes the sheet */
  open({ title, note = '', body = null, items = [], actions = [] }) {
    this.close();
    const run = (it) => () => { this.close(); it.act?.(); };
    const panel = el('div', { class: 'ed-sheet-panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      el('h2', {}, title), note ? el('p', { class: 'ed-sheet-note' }, note) : null, body,
      items.filter(Boolean).map((it) => el('button', { class: `ed-sheet-item${it.danger ? ' danger' : ''}`, disabled: !!it.disabled, onclick: run(it) }, el('span', {}, it.label), it.sub ? el('small', {}, it.sub) : null)),
      actions.length ? el('div', { class: 'actions' }, actions.map((a) => el('button', { class: `btn light ${a.solid ? 'solid' : 'line'}`, onclick: run(a) }, a.label))) : null);
    const up = this.up = el('div', { class: 'ed-sheet', onclick: (e) => { if (e.target === up) this.close(); } }, panel);
    this.root.append(up);
    return panel;
  }

  /** Ask for a name; `ok` gets it once it is not empty. `more` = further buttons that take the name too. */
  ask(title, label, value, ok, note = '', more = []) {
    const input = el('input', { class: 'ed-input', type: 'text', maxlength: '40', 'aria-label': label, value, enterkeyhint: 'done' });
    const go = (act = ok) => { const v = input.value.replace(/\s+/g, ' ').trim(); if (!v) return input.focus(); this.close(); act(v); };
    input.onkeydown = (e) => { if (e.key === 'Enter') go(); };
    const panel = this.open({ title, note, body: input });
    panel.append(el('div', { class: 'actions' }, el('button', { class: 'btn light line', onclick: () => this.close() }, '取消'), more.map((m) => el('button', { class: 'btn light line', onclick: () => go(m.act) }, m.label)), el('button', { class: 'btn light solid', onclick: () => go() }, '保存')));
    input.focus(); input.select();
  }
}

/** "拍到 12/23": what a new preset, LUT or version is called until the user types a name. */
export const newName = () => `拍到 ${new Date().toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })}`;
