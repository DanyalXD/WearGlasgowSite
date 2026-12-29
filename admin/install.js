(() => {
  const panel = document.getElementById("install-panel");
  const button = document.getElementById("install-app");
  const help = document.getElementById("install-help");
  const standalone = matchMedia("(display-mode: standalone)");
  let promptEvent;
  let installed = false;

  function update() {
    panel.hidden = installed || standalone.matches || navigator.standalone === true;
    button.hidden = !promptEvent;
    if (promptEvent) {
      help.textContent = "Open the studio in its own window. You’ll need an internet connection.";
    } else if (/iPhone|iPad|iPod/.test(navigator.userAgent) ||
               (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) {
      help.textContent = "In Safari, tap Share, then Add to Home Screen. Keep Open as Web App enabled and tap Add.";
    } else if (/Android/.test(navigator.userAgent)) {
      help.textContent = "In Chrome, tap ⋮, then Add to Home screen and choose Install.";
    } else {
      help.textContent = "Use the install icon in Chrome or Edge’s address bar, or choose File → Add to Dock in Safari on Mac.";
    }
  }

  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    promptEvent = event;
    update();
  });
  button.addEventListener("click", async () => {
    if (!promptEvent) return;
    const invitation = promptEvent;
    promptEvent = null;
    button.disabled = true;
    try {
      await invitation.prompt();
      installed ||= (await invitation.userChoice).outcome === "accepted";
    } catch {
      // Show the browser menu instructions when a native prompt is unavailable.
    } finally {
      button.disabled = false;
      update();
    }
  });
  window.addEventListener("appinstalled", () => {
    installed = true;
    promptEvent = null;
    update();
  });
  standalone.addEventListener("change", update);
  update();

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js", { scope: "./" })
      .catch(error => console.warn("Studio offline screen unavailable", error));
  }
})();
