// A small dialog with a question: a few fields and a button that confirms them, or one button per
// answer. Nothing is done when it is cancelled (Cancel, Escape). For a plain yes or no there is
// confirmDialog in api.js.
import { h } from './api.js';

let made = 0;
/**
 * choices: [[value, label]], the answer is the value that was pressed. Without them, fields (page
 * elements) are shown with one button; read() gives the answer, and may throw an Error whose words
 * are shown in the dialog, which then stays open. Resolves with the answer, or null when cancelled.
 */
export function askDialog({ title, body, choices = null, fields = [], confirm = 'Save', read = () => true }) {
  const id = `ask-${++made}`, warn = h('p', { class: 'a-warn', role: 'alert' });
  const cancel = h('button', { class: 'btn btn-secondary', type: 'button' }, 'Cancel');
  const buttons = choices ? choices.map(([value, label]) => h('button', { class: 'btn btn-primary', type: 'button', 'data-answer': value }, label)) : [h('button', { class: 'btn btn-primary', type: 'submit' }, confirm)];
  const form = h('form', { novalidate: true }, h('h2', { id }, title), body ? h('p', {}, body) : null, ...fields, warn, h('div', { class: 'a-actions' }, ...(choices ? [...buttons, cancel] : [cancel, ...buttons])));
  const dlg = h('dialog', { class: `a-dialog a-ask${choices ? ' a-ask-choices' : ''}`, 'aria-labelledby': id }, form);
  document.body.append(dlg);
  return new Promise((resolve) => {
    let answer = null;
    const done = (v) => { answer = v; dlg.close(); };
    dlg.addEventListener('close', () => { dlg.remove(); resolve(answer); });
    cancel.addEventListener('click', () => done(null));
    if (choices) for (const b of buttons) b.addEventListener('click', () => done(b.dataset.answer));
    form.addEventListener('submit', (e) => { e.preventDefault(); if (choices) return; try { done(read()); } catch (x) { warn.textContent = x.message; } });
    form.addEventListener('input', () => { warn.textContent = ''; }); // what was said about an answer goes when the answer changes
    dlg.showModal();
    (form.querySelector('select, input, textarea') || buttons[0]).focus();
  });
}
