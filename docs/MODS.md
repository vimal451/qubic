# Mods

A mod is a small addition to Qubic: a button, a panel, a style, an extra API route. It lives in its own
folder, needs no git, and survives updates to Qubic. When a change is bigger than that, change Qubic's
code instead (see [DEVELOPING.md](DEVELOPING.md)).

## Where mods live

| Folder | What it is | Runs when |
| --- | --- | --- |
| `~/.qubic/mods/<name>/` | Installed by you | You approve its exact files in Studio → Mods. Any change to them asks again. |
| `<qubic>/mods/<name>/` | Part of a version of Qubic's code, for example an idea you kept | That version runs |

`<name>` is lowercase letters, digits and `-`, up to 32 characters.

**Safe mode** loads no mods: `qubic start --safe`, **Restart without mods** under Studio → Your Qubic, or
`qubic rescue` (which also goes back to stock Qubic). Adding `?safe` to the address loads the page without
mods once.

## The folder

```
hello/
  mod.json     required
  client.js    optional, runs in the page
  style.css    optional, added to the page
  server.js    optional, runs inside Qubic's server
```

`mod.json`:

```json
{ "name": "Hello", "description": "Says hello.", "version": "1.0", "api": 1 }
```

`api` is the mod API version below. A mod for another version is shown with a problem and not loaded.

## Mod API 1

### Page: `client.js`

```js
qubicMod('hello', (q) => {
  q.addButton({ label: 'Hello', title: 'Say hello', onClick: () => q.toast('Hello!') });
  q.on('state', (state) => { /* each refresh: state.sessions, ... */ });
  q.on('open', (id) => { /* a session was opened */ });
});
```

| `q.` | |
| --- | --- |
| `version`, `name` | `1`, and the mod's folder name |
| `on('state' \| 'open', fn)` | Called on each refresh with the dashboard state, or when a session opens with its id |
| `addButton({ label, title, onClick })` | A button in the top bar, before Studio. Returns the element |
| `toast(text)` | A short message |
| `fetch(path, init)` | This mod's own server routes: `/api/mod/<name><path>` |
| `qubic(method, url, body)` | Qubic's own API, for example `q.qubic('GET', '/api/state')` |
| `store.get(key)`, `store.set(key, value)` | Saved in this browser, per mod |
| `el(tag, className, text)` | Make an element |
| `state()`, `openId()` | The latest state, and the open session's id |

An error in a mod is caught, shown once, and listed under Studio → Mods. It does not stop Qubic.

### Server: `server.js`

```js
export default (q) => {
  q.route('get', '/ping', (req, res) => res.json({ pong: true })); // GET /api/mod/hello/ping
};
```

| `q.` | |
| --- | --- |
| `route(method, path, handler)` | `get`, `post`, `put` or `delete`, under `/api/mod/<name>`. Answers only while the mod is on |
| `log(...)` | To Qubic's log, marked with the mod's name |
| `state()` | The dashboard state |

The server part runs with your permissions: it can read your files and start programs. Studio says so
before you approve it.

## Making one with Studio

Ask a Studio chat for the change; it chooses a mod when one is enough. It puts the mod in
`mods/<name>/` in its copy. An idea that only adds a mod shows **Install as mod**: the mod is copied to
`~/.qubic/mods`, where it survives updates, and you approve it there. **Keep it** instead puts it in your
version of Qubic's code.
