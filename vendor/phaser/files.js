/**
 * Hands Phaser itself, the player and the reference to Benchtop's page, which cannot read this place:
 * for games that are saved, and for the help (MIT, Benchtop).
 */
addEventListener('message', async (e) => {
  if (e.source !== parent || !Array.isArray(e.data?.get) || !e.ports[0]) return;
  try {
    const files = {};
    for (const name of e.data.get) {
      if (!/^[\w-]+(?:\.[\w-]+)+$/.test(name)) throw new Error(`${name} is not a file here.`);
      const answer = await fetch(name);
      if (!answer.ok) throw new Error(`${name} is missing.`);
      files[name] = new Uint8Array(await answer.arrayBuffer());
    }
    e.ports[0].postMessage({ files });
  } catch (error) {
    e.ports[0].postMessage({ error: String(error?.message ?? error) });
  }
});
parent.postMessage('phaser-files-ready', '*');
