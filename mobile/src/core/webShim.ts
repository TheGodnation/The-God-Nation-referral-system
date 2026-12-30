// Two things a phone's browser does and an app's web view does not: the "share to other apps" list, and saving a picture the page
// made (a certificate, the daily picture). This script, put into the web view, passes both on to the app. The website needs no change.

export const webShimScript = `(function(){
  if (window.__GN_SHIM) return;
  window.__GN_SHIM = true;
  function post(m) { if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(m)); }
  if (!navigator.share) {
    navigator.canShare = function (d) { return !(d && d.files && d.files.length); };
    navigator.share = function (d) {
      d = d || {};
      if (d.files && d.files.length) return Promise.reject(new Error('files cannot be shared here'));
      post({ type: 'gn-share', title: String(d.title || '').slice(0, 200), text: String(d.text || '').slice(0, 4000), url: String(d.url || '').slice(0, 1000) });
      return Promise.resolve();
    };
  }
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[download]') : null;
    if (!a) return;
    var href = String(a.href || '');
    if (href.indexOf('blob:') !== 0 && href.indexOf('data:') !== 0) return;
    e.preventDefault();
    var name = a.getAttribute('download') || '';
    fetch(href).then(function (r) { return r.blob(); }).then(function (b) {
      var reader = new FileReader();
      reader.onload = function () {
        var s = String(reader.result);
        post({ type: 'gn-file', name: name, mime: b.type || '', data: s.slice(s.indexOf(',') + 1) });
      };
      reader.readAsDataURL(b);
    }).catch(function () {});
  }, true);
})();true;`;
