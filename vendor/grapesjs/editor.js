/* Benchtop's set-up for GrapesJS: the page builder with its webpage preset, basic blocks,
   forms and ZIP export, saving to this browser's storage only (never a server). */
(function () {
  var plugin = function (name) {
    var p = window[name];
    return p && p.default ? p.default : p;
  };
  var plugins = ['grapesjs-blocks-basic', 'grapesjs-plugin-forms', 'grapesjs-plugin-export', 'grapesjs-preset-webpage']
    .map(plugin)
    .filter(Boolean);
  var editor = grapesjs.init({
    container: '#gjs',
    height: '100%',
    fromElement: true,
    plugins: plugins,
    storageManager: { type: 'local', autosave: true, stepsBeforeSave: 1, options: { local: { key: 'benchtop-grapesjs' } } },
    assetManager: { upload: false, embedAsBase64: true },
    canvas: { styles: [], scripts: [] },
  });
  window.benchtopEditor = editor;
  document.body.setAttribute('data-ready', 'true');
})();
