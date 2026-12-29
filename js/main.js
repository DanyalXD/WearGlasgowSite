"use strict";
(() => {
  const menuToggle = document.querySelector(".menu-toggle");
  const navigation = document.getElementById("site-navigation");
  if (menuToggle && navigation) {
    const isOpen = () => menuToggle.getAttribute("aria-expanded") === "true";
    const setOpen = (open) => {
      menuToggle.setAttribute("aria-expanded", String(open));
      menuToggle.querySelector(".menu-toggle-label").textContent = open ? "Close" : "Menu";
    };
    menuToggle.addEventListener("click", () => setOpen(!isOpen()));
    navigation.addEventListener("click", (event) => {
      if (event.target.closest("a")) setOpen(false);
    });
    const closeOutside = (event) => {
      if (isOpen() && !navigation.contains(event.target) && !menuToggle.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener("click", closeOutside);
    document.addEventListener("focusin", closeOutside);
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && isOpen()) {
        setOpen(false);
        menuToggle.focus();
      }
    });
    window.matchMedia("(max-width: 700px)").addEventListener?.("change", () => setOpen(false));
    menuToggle.hidden = false;
  }

  const controls = document.querySelector(".gallery-controls");
  if (controls) {
    const photos = document.querySelectorAll(".hero-media img");
    const [previous, next] = controls.querySelectorAll("button");
    const counter = controls.querySelector(".counter span");
    const announcement = controls.querySelector("[role=status]");
    let current = 0;
    const changePhoto = (step) => {
      photos[current].hidden = true;
      current = (current + step + photos.length) % photos.length;
      photos[current].hidden = false;
      counter.textContent = String(current + 1).padStart(2, "0");
      controls.style.setProperty("--position", `${current * 100}%`);
      announcement.textContent = `Photo ${current + 1} of ${photos.length}. ${photos[current].alt}`;
    };
    previous.addEventListener("click", () => changePhoto(-1));
    next.addEventListener("click", () => changePhoto(1));
    controls.hidden = false;
  }

  const form = document.getElementById("contact-form");
  if (!form) return;
  const button = form.querySelector("button[type=submit]");
  const status = document.getElementById("contact-status");
  const config = window.WEAR_CONTACT;
  const fields = form.querySelector("fieldset");
  let busy = false;
  let requestId;
  let lastPayload;
  if (!config?.enabled || !config.endpoint || !window.crypto?.randomUUID) {
    status.textContent = "Online enquiries are temporarily unavailable. Please check back soon.";
    return;
  }
  fields.disabled = false;
  status.textContent = "";
  form.addEventListener("input", (event) => {
    event.target.setCustomValidity("");
    if (!busy) {
      status.textContent = "";
      delete status.dataset.state;
    }
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(form);
    const enquiry = Object.fromEntries(["name", "email", "phone", "message", "website"].map((key) => [key, String(data.get(key) || "").trim()]));
    if (data.get("preferredDate")) enquiry.preferredDate = data.get("preferredDate");
    form.elements.name.setCustomValidity(enquiry.name ? "" : "Please enter your name.");
    form.elements.email.setCustomValidity(/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(enquiry.email)
      ? "" : "Enter an email address such as name@example.com.");
    form.elements.message.setCustomValidity(enquiry.message.length >= 10
      ? "" : "Please enter at least 10 characters, excluding spaces at the start and end.");
    if (!form.reportValidity()) return;
    const payload = JSON.stringify(enquiry);
    if (payload !== lastPayload) {
      requestId = crypto.randomUUID();
      lastPayload = payload;
    }
    busy = true;
    fields.disabled = true;
    button.textContent = "Sending...";
    form.setAttribute("aria-busy", "true");
    status.textContent = "Sending your enquiry...";
    status.dataset.state = "pending";
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25000);
    try {
      const response = await fetch(config.endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...enquiry, requestId }), signal: controller.signal,
        credentials: "omit", referrerPolicy: "no-referrer"
      });
      if (!response.ok) {
        if (response.status === 409 && enquiry.preferredDate) {
          document.getElementById("preferred-date").dispatchEvent(new Event("stale"));
          throw new Error("That date is no longer available. Choose another or send your enquiry without a date.");
        }
        if (response.status === 400) throw new Error("Please check your contact details and project description, then try again.");
        if (response.status === 429) throw new Error("We have received too many enquiries. Please try again later.");
        throw new Error("We could not confirm receipt of your enquiry. Your message is still here; please try again.");
      }
      status.textContent = "Thank you. Your enquiry has been received. We'll be in touch.";
      status.dataset.state = "success";
      form.reset();
      requestId = undefined;
      lastPayload = undefined;
    } catch (error) {
      status.textContent = error.name === "AbortError" || error instanceof TypeError
        ? "We could not confirm receipt of your enquiry. Please check your connection and try again."
        : error.message;
      status.dataset.state = "error";
    } finally {
      clearTimeout(timeout);
      busy = false;
      fields.disabled = false;
      button.textContent = "Send enquiry";
      form.removeAttribute("aria-busy");
    }
  });
})();
