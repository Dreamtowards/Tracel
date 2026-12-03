(function () {
  var signaled = false;
  var zh = /^zh/i.test(navigator.language || "");
  var labels = zh
    ? {
        starting: "正在启动后台服务…",
        loading_ui: "正在加载界面资源…",
        loading_modules: "正在加载应用模块…",
        initializing_workspace: "正在初始化工作区…",
        ready: "准备就绪",
      }
    : {
        starting: "Starting services…",
        loading_ui: "Loading interface…",
        loading_modules: "Loading modules…",
        initializing_workspace: "Initializing workspace…",
        ready: "Ready",
      };

  var stageEl = document.getElementById("splash-stage");
  var percentEl = document.getElementById("splash-percent");
  var fillEl = document.getElementById("splash-fill");

  function renderStatus(percent, stage) {
    var clamped = Math.max(0, Math.min(100, Number(percent) || 0));
    if (stageEl && labels[stage]) stageEl.textContent = labels[stage];
    if (percentEl) percentEl.textContent = clamped + "%";
    if (fillEl) fillEl.style.width = clamped + "%";
  }

  function invoke(command) {
    var internals = window.__TAURI_INTERNALS__;
    if (internals && typeof internals.invoke === "function") {
      return Promise.resolve(internals.invoke(command));
    }
    return Promise.resolve(null);
  }

  var isPreview = new URLSearchParams(window.location.search).get("preview") === "1";
  if (isPreview) {
    renderStatus(65, "initializing_workspace");
    var closeBtn = document.getElementById("preview-close");
    if (closeBtn) {
      closeBtn.hidden = false;
      closeBtn.addEventListener("click", function () {
        invoke("close_splash_preview").catch(function () {});
      });
    }
    window.addEventListener("keydown", function (event) {
      if (event.key === "Escape") {
        invoke("close_splash_preview").catch(function () {});
      }
    });
  } else {
    renderStatus(15, "starting");
    var refresh = function () {
      invoke("splash_status")
        .then(function (status) {
          if (status && typeof status.percent === "number") {
            renderStatus(status.percent, status.stage);
          }
        })
        .catch(function () {});
    };
    refresh();
    window.setInterval(refresh, 90);
  }

  function ready() {
    if (signaled) return;
    signaled = true;
    invoke("splash_ready").catch(function () {});
  }
  var fallback = window.setTimeout(ready, 50);
  requestAnimationFrame(function () {
    requestAnimationFrame(function () {
      window.clearTimeout(fallback);
      ready();
    });
  });
})();
