/* Plays SWF bytes posted by Benchtop's SWF tool: {type: 'play', bytes: ArrayBuffer, name}.
   Ruffle loads its WebAssembly core from this folder; nothing is fetched from elsewhere. */
(function () {
  var stage = document.getElementById('stage');
  window.RufflePlayer = window.RufflePlayer || {};
  window.RufflePlayer.config = {
    publicPath: './',
    polyfills: false,
    autoplay: 'on',
    unmuteOverlay: 'hidden',
    letterbox: 'on',
    warnOnUnsupportedContent: false,
    showSwfDownload: false,
    contextMenu: 'rightClickOnly',
    upgradeToHttps: false,
    allowNetworking: 'none',
    openUrlMode: 'deny',
    logLevel: 'error',
  };
  var player = null;
  function report(state, detail) {
    try { parent.postMessage({ source: 'benchtop-ruffle', state: state, detail: detail || '' }, '*'); } catch (e) { /* no parent */ }
  }
  window.addEventListener('message', function (event) {
    var job = event.data;
    if (!job || job.type !== 'play' || !job.bytes) return;
    try {
      var ruffle = window.RufflePlayer.newest();
      if (player) player.remove();
      stage.innerHTML = '';
      player = ruffle.createPlayer();
      stage.appendChild(player);
      var loaded = player.ruffle ? player.ruffle().load({ data: job.bytes, swfFileName: job.name || 'movie.swf' }) : player.load({ data: job.bytes, swfFileName: job.name || 'movie.swf' });
      Promise.resolve(loaded).then(function () { report('playing'); }, function (error) { report('error', String(error && error.message || error)); });
    } catch (error) {
      report('error', String(error && error.message || error));
    }
  });
  report('ready');
  document.body.setAttribute('data-ready', 'true');
})();
