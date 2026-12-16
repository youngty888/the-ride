// A rider can delete a post (and its photo) from this phone, after a confirm.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

function setup({yes = true, saveOk = true} = {}) {
  let posts = [{id: 'p1', title: 'My bike'}, {id: 'p2', title: 'Mt Lemmon'}];
  const toasts = []; let renders = 0;
  const ctx = vm.createContext({console, Date, Math,
    document: {addEventListener() {}}, confirm: () => yes,
    Storage: {getPosts: () => posts, deletePost: id => { if (!saveOk) return false; posts = posts.filter(p => p.id !== id); return true; }}});
  vm.runInContext(src + '\nthis.A = App;', ctx);
  ctx.A.renderBlog = () => renders++;
  ctx.A.toast = m => toasts.push(m);
  return {A: ctx.A, ids: () => posts.map(p => p.id).join(), toasts, renders: () => renders};
}

test('deletes only the chosen post and redraws', () => {
  const t = setup();
  t.A.deletePost('p1');
  assert.equal(t.ids(), 'p2');
  assert.equal(t.renders(), 1);
});

test('cancel or an unknown post changes nothing', () => {
  const t = setup({yes: false});
  t.A.deletePost('p1'); t.A.deletePost('nope');
  assert.equal(t.ids(), 'p1,p2');
  assert.equal(t.renders(), 0);
});

test('a failed save says so', () => {
  const t = setup({saveOk: false});
  t.A.deletePost('p1');
  assert.match(t.toasts[0], /not deleted/);
});
