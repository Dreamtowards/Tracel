(function () {
  var signaled = false;
  function ready() {
    if (signaled) return;
    signaled = true;
    var internals = window.__TAURI_INTERNALS__;
    if (internals && typeof internals.invoke === "function") {
      Promise.resolve(internals.invoke("splash_ready")).catch(function () {});
    }
  }
  var fallback = window.setTimeout(ready, 50);
  requestAnimationFrame(function () {
    requestAnimationFrame(function () {
      window.clearTimeout(fallback);
      ready();
    });
  });
})();
