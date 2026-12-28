/** The page a phone opens to send its photographs into the Scan Studio, over the local network. */
export function phonePage(title: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Send pages to Benchtop</title>
<style>
:root { --paper: #f2f4f1; --ink: #16211b; --soft: #55645b; --go: #17694a; --on: #fff; --line: #c9d2cb; }
@media (prefers-color-scheme: dark) { :root { --paper: #131a16; --ink: #edf3ef; --soft: #a5b3aa; --go: #4fc08d; --on: #08130d; --line: #33403a; } }
* { box-sizing: border-box; }
body { margin: 0; padding: 20px 18px 40px; background: var(--paper); color: var(--ink); font: 17px/1.45 system-ui, sans-serif; }
h1 { margin: 0 0 4px; font-size: 22px; }
p { margin: 0 0 18px; color: var(--soft); }
label { display: block; margin: 0 0 12px; padding: 18px; border-radius: 12px; background: var(--go); color: var(--on); font-size: 19px; font-weight: 600; text-align: center; }
label.plain { border: 1px solid var(--line); background: none; color: var(--ink); font-size: 16px; font-weight: 500; padding: 13px; }
label:focus-within { outline: 3px solid var(--ink); outline-offset: 2px; }
input { position: absolute; opacity: 0; width: 1px; height: 1px; }
ul { display: grid; grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); gap: 10px; margin: 20px 0 0; padding: 0; list-style: none; }
li { font-size: 14px; color: var(--soft); }
li img { display: block; width: 100%; height: 120px; object-fit: cover; border-radius: 8px; border: 1px solid var(--line); }
li.bad { color: #b3261e; }
@media (prefers-color-scheme: dark) { li.bad { color: #ff8f86; } }
</style>
</head>
<body>
<h1>${title.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)}</h1>
<p>Each picture goes straight to the computer you scanned the code from, and nowhere else.</p>
<label>Take a picture<input type="file" accept="image/*" capture="environment" id="take"></label>
<label class="plain">Choose pictures from the gallery<input type="file" accept="image/*" multiple id="pick"></label>
<ul id="list" aria-live="polite"></ul>
<script>
var code = location.hash.slice(1);
var list = document.getElementById('list');
var line = Promise.resolve();
function read(file) { return new Promise(function (ok, no) { var r = new FileReader(); r.onload = function () { ok(r.result); }; r.onerror = no; r.readAsDataURL(file); }); }
function send(file) {
  var li = document.createElement('li');
  var img = document.createElement('img');
  img.alt = '';
  img.src = URL.createObjectURL(file);
  var say = document.createElement('span');
  say.textContent = 'Waiting';
  li.append(img, say);
  list.prepend(li);
  var token = Date.now().toString(36) + Math.random().toString(36).slice(2);
  function go() {
    say.textContent = 'Sending';
    li.className = '';
    return read(file).then(function (data) {
      return fetch('send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: token, code: code, data: { page: '1' }, files: [{ field: 'page', name: file.name, type: file.type, data: data }] }) });
    }).then(function (r) {
      if (!r.ok) return r.text().then(function (t) { throw new Error(t.slice(0, 120)); });
      say.textContent = 'Sent';
    }).catch(function (e) {
      li.className = 'bad';
      say.textContent = 'Not sent: ' + (e.message || 'no connection') + ' ';
      var again = document.createElement('button');
      again.textContent = 'Again';
      again.onclick = function () { line = line.then(go); };
      say.append(again);
    });
  }
  line = line.then(go);
}
['take', 'pick'].forEach(function (id) {
  var i = document.getElementById(id);
  i.addEventListener('change', function () { Array.prototype.forEach.call(i.files, send); i.value = ''; });
});
</script>
</body>
</html>
`;
}
