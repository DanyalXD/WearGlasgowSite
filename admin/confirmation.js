// One confirmation at a time. Only an explicit press of the action can approve it.
let pending;

export function dismissConfirmation() {
  pending?.(false);
}

export function confirmAction({ title, message, action, cancel = "Cancel", danger = false, summary }) {
  if (pending) return Promise.resolve(false);

  const dialog = document.createElement("dialog");
  dialog.className = "studio-confirm";
  dialog.classList.toggle("is-danger", danger);
  dialog.setAttribute("aria-labelledby", "confirm-title");
  dialog.setAttribute("aria-describedby", "confirm-body");
  dialog.innerHTML = `
    <div class="confirm-content">
      <div class="confirm-heading">
        <svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path/></svg>
        <h2 id="confirm-title"></h2>
      </div>
      <div id="confirm-body">
        <div class="confirm-summary" hidden>
          <div><strong></strong><span></span></div>
          <b></b>
        </div>
        <p></p>
      </div>
      <div class="confirm-buttons">
        <button type="button" class="button" data-cancel autofocus></button>
        <button type="button" class="button primary" data-confirm></button>
      </div>
    </div>`;
  const find = selector => dialog.querySelector(selector);
  find("path").setAttribute("d", danger ? "M12 5v9m0 4v1" : "m5 12 5 5L19 7");
  find("h2").textContent = title;
  find("p").textContent = message;
  find("[data-cancel]").textContent = cancel;
  find("[data-confirm]").textContent = action;
  if (summary) {
    find(".confirm-summary").hidden = false;
    find("strong").textContent = summary.label;
    find("span").textContent = summary.detail || "";
    find("b").textContent = summary.value || "";
  }

  document.body.append(dialog);
  dialog.showModal();
  return new Promise(resolve => {
    function finish(approved) {
      if (pending !== finish) return;
      pending = null;
      dialog.close();
      dialog.remove();
      resolve(approved);
    }
    pending = finish;
    find("[data-confirm]").onclick = () => finish(true);
    find("[data-cancel]").onclick = () => finish(false);
    dialog.onclick = event => { if (event.target === dialog) finish(false); };
    dialog.onclose = () => finish(false); // Escape or the device back button.
  });
}
