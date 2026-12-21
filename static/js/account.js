import { protectedFetch } from "./app-config.js";
import { language, translate } from "./language.js";

const els = {};
let account = null;
let providerTimer = 0;
let providerBusy = false;
let profilePictureBusy = false;
const PROVIDER_SIGNIN_KEY = "logbook-pending-provider-signin";

async function request(url, { method = "GET", body } = {}) {
  const options = { method, headers: { Accept: "application/json" } };
  if (body !== undefined) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  const response = await protectedFetch(url, options);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(payload.error || "Account request failed."), { status: response.status });
  return payload;
}

function showMessage(message = "", error = false) {
  if (!els.status) return;
  els.status.textContent = message ? translate(message) : "";
  els.status.dataset.type = error ? "error" : "";
}

function updateView(next, message = "") {
  const wasSignedIn = Boolean(account?.signedIn);
  account = next;
  const signedIn = Boolean(account?.signedIn);
  const username = String(account?.account?.username || "").trim();
  if (els.heading) els.heading.textContent = signedIn && username ? username : translate("Account");
  if (els.status) els.status.textContent = message ? translate(message) : signedIn ? translate("Signed in") : translate(account?.message || "Not signed in");
  if (els.signIn) els.signIn.hidden = signedIn;
  if (els.create) els.create.hidden = signedIn;
  if (els.signOut) els.signOut.hidden = !signedIn;
  const hasProfilePicture = Boolean(account?.account?.hasProfilePicture);
  if (els.profilePictureButton) els.profilePictureButton.hidden = !signedIn;
  if (els.removePictureButton) els.removePictureButton.hidden = !signedIn || !hasProfilePicture;
  if (els.avatarImage && els.avatarFallback) {
    if (signedIn && hasProfilePicture) {
      els.avatarImage.src = `/api/account/profile-picture?version=${Date.now()}`;
      els.avatarImage.hidden = false;
      els.avatarFallback.hidden = true;
    } else {
      els.avatarImage.removeAttribute("src");
      els.avatarImage.hidden = true;
      els.avatarFallback.hidden = false;
    }
  }
  if (wasSignedIn !== signedIn || message) {
    window.dispatchEvent(new CustomEvent("fishing-account-status-changed", { detail: { signedIn, account: account?.account || null } }));
  }
}

function setProfilePictureStatus(message = "", error = false) {
  if (!els.profilePictureStatus) return;
  els.profilePictureStatus.textContent = message ? translate(message) : "";
  els.profilePictureStatus.hidden = !message;
  els.profilePictureStatus.dataset.type = error ? "error" : "";
}

function setProfilePictureBusy(busy) {
  profilePictureBusy = busy;
  [els.profilePictureButton, els.removePictureButton].forEach(button => {
    if (!button) return;
    button.disabled = busy;
    if (busy) button.setAttribute("aria-busy", "true");
    else button.removeAttribute("aria-busy");
  });
}

async function uploadProfilePicture(event) {
  const file = event.currentTarget?.files?.[0];
  event.currentTarget.value = "";
  if (!file || profilePictureBusy) return;
  if (file.size > 5 * 1024 * 1024) {
    setProfilePictureStatus("Choose an image that is 5 MB or smaller.", true);
    return;
  }
  setProfilePictureBusy(true);
  setProfilePictureStatus("Uploading profile picture…");
  try {
    const response = await protectedFetch("/api/account/profile-picture", {
      method: "PUT",
      headers: { Accept: "application/json", "Content-Type": file.type || "application/octet-stream" },
      body: file,
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Could not upload the profile picture.");
    updateView(await request("/api/account"));
    setProfilePictureStatus("Profile picture updated.");
  } catch (error) {
    setProfilePictureStatus(error.message || "Could not upload the profile picture.", true);
  } finally {
    setProfilePictureBusy(false);
  }
}

async function removeProfilePicture() {
  if (profilePictureBusy) return;
  setProfilePictureBusy(true);
  setProfilePictureStatus("Removing profile picture…");
  try {
    await request("/api/account/profile-picture", { method: "DELETE", body: {} });
    updateView(await request("/api/account"));
    setProfilePictureStatus("Profile picture removed.");
  } catch (error) {
    setProfilePictureStatus(error.message || "Could not remove the profile picture.", true);
  } finally {
    setProfilePictureBusy(false);
  }
}

async function loadStatus() {
  try {
    updateView(await request("/api/account"));
  } catch (error) {
    updateView({ signedIn: false }, language() === "fr" ? `État du compte indisponible : ${error.message}` : `Account status is unavailable: ${error.message}`);
  }
}

function openSignin() {
  if (!els.dialog || els.dialog.open) return;
  if (els.error) { els.error.textContent = ""; els.error.hidden = true; }
  els.dialog.showModal();
  els.username?.focus();
}

function setSigninError(message) {
  if (!els.error) return;
  els.error.textContent = translate(message);
  els.error.hidden = false;
}

function clearProviderFlow() {
  clearTimeout(providerTimer);
  providerTimer = 0;
  providerBusy = false;
  try { localStorage.removeItem(PROVIDER_SIGNIN_KEY); } catch { /* Sign-in still works when storage is unavailable. */ }
  els.providerButtons?.forEach(button => { button.disabled = false; button.removeAttribute("aria-busy"); });
  if (els.submit) { els.submit.disabled = false; els.submit.removeAttribute("aria-busy"); }
  if (els.providerStatus) { els.providerStatus.textContent = ""; els.providerStatus.hidden = true; }
}

function saveProviderFlow(flow) {
  try { localStorage.setItem(PROVIDER_SIGNIN_KEY, JSON.stringify(flow)); } catch { /* In-memory polling remains available. */ }
}

function readProviderFlow() {
  try {
    const value = JSON.parse(localStorage.getItem(PROVIDER_SIGNIN_KEY) || "null");
    return value && typeof value.state === "string" && typeof value.startedAt === "number" ? value : null;
  } catch { return null; }
}

function providerStatus(message) {
  if (!els.providerStatus) return;
  els.providerStatus.textContent = translate(message);
  els.providerStatus.hidden = !message;
}

async function pollProviderSignin() {
  if (providerBusy) return;
  providerBusy = true;
  const flow = readProviderFlow();
  if (!flow || Date.now() - flow.startedAt > 10 * 60_000) {
    clearProviderFlow();
    providerStatus("This sign-in request expired. Try again.");
    return;
  }
  try {
    const next = await request("/api/account/oauth/poll", { method: "POST", body: { state: flow.state } });
    if (next.signedIn) {
      clearProviderFlow();
      updateView(next);
      els.dialog?.close();
      return;
    }
    if (["denied", "expired"].includes(next.status)) {
      clearProviderFlow();
      providerStatus(next.status === "denied" ? "Sign-in was cancelled." : "This sign-in request expired. Try again.");
      return;
    }
    providerStatus("Connecting to your account…");
  } catch (error) {
    providerStatus(error.message || "Could not connect to your account.");
  } finally {
    providerBusy = false;
    if (readProviderFlow()) providerTimer = setTimeout(pollProviderSignin, 1500);
  }
}

async function startProviderSignin(event) {
  if (providerBusy) return;
  const provider = event.currentTarget?.dataset.accountProviderSignin;
  if (!new Set(["google", "apple"]).has(provider)) return;
  providerBusy = true;
  els.providerButtons.forEach(button => { button.disabled = true; button.setAttribute("aria-busy", "true"); });
  providerStatus("Connecting to your account…");
  try {
    const started = await request(`/api/account/oauth/start/${provider}`, { method: "POST", body: {} });
    saveProviderFlow({ state: started.state, startedAt: Date.now() });
    const systemBrowser = document.documentElement.hasAttribute("data-system-account-browser");
    if (!systemBrowser) window.open(started.url, "_blank", "noopener,noreferrer");
    providerBusy = false;
    await pollProviderSignin();
  } catch (error) {
    providerBusy = false;
    clearProviderFlow();
    setSigninError(error.message || "Could not start account sign-in.");
  }
}

async function submitSignin(event) {
  event.preventDefault();
  if (providerBusy) return;
  const username = els.username?.value.trim() || "";
  const password = els.password?.value || "";
  if (!username || !password) { setSigninError("Enter your username and password."); return; }
  if (els.submit) { els.submit.disabled = true; els.submit.setAttribute("aria-busy", "true"); }
  try {
    const result = await request("/api/account/password-signin", { method: "POST", body: { username, password } });
    updateView({ signedIn: true, account: result.account });
    els.dialog?.close();
  } catch (error) {
    setSigninError(error.message || "Could not sign in.");
  } finally {
    if (els.submit) { els.submit.disabled = false; els.submit.removeAttribute("aria-busy"); }
    if (els.password) els.password.value = "";
  }
}

async function signOut() {
  if (!window.confirm(translate("Sign out of your account? Your local logbook stays on this device."))) return;
  if (els.signOut) { els.signOut.disabled = true; els.signOut.setAttribute("aria-busy", "true"); }
  try {
    const result = await request("/api/account/logout", { method: "POST", body: {} });
    updateView({ signedIn: false }, result.warning || "Signed out.");
  } catch (error) {
    showMessage(error.message || "Could not sign out.", true);
  } finally {
    if (els.signOut) { els.signOut.disabled = false; els.signOut.removeAttribute("aria-busy"); }
  }
}

export function setup() {
  els.heading = document.querySelector("#accountProfileHeading");
  els.status = document.querySelector("#logbookAccountStatus");
  els.avatarImage = document.querySelector("#logbookAccountAvatarImage");
  els.avatarFallback = document.querySelector("#logbookAccountAvatarFallback");
  els.signIn = document.querySelector("#logbookAccountSignInButton");
  els.create = document.querySelector("#logbookAccountCreateLink");
  els.signOut = document.querySelector("#logbookAccountSignOutButton");
  els.profilePictureInput = document.querySelector("#logbookAccountProfilePictureInput");
  els.profilePictureButton = document.querySelector("#logbookAccountProfilePictureButton");
  els.removePictureButton = document.querySelector("#logbookAccountRemovePictureButton");
  els.profilePictureStatus = document.querySelector("#logbookAccountProfilePictureStatus");
  els.dialog = document.querySelector("#logbookAccountSignInDialog");
  els.form = document.querySelector("#logbookAccountSignInForm");
  els.username = document.querySelector("#logbookAccountUsername");
  els.password = document.querySelector("#logbookAccountPassword");
  els.error = document.querySelector("#logbookAccountSignInError");
  els.submit = document.querySelector("#logbookAccountSignInSubmit");
  els.providerStatus = document.querySelector("#logbookAccountSignInStatus");
  els.providerButtons = Array.from(document.querySelectorAll("[data-account-provider-signin]"));
  if (!els.heading) return;
  els.signIn?.addEventListener("click", openSignin);
  els.signOut?.addEventListener("click", signOut);
  els.profilePictureButton?.addEventListener("click", () => els.profilePictureInput?.click());
  els.profilePictureInput?.addEventListener("change", uploadProfilePicture);
  els.removePictureButton?.addEventListener("click", removeProfilePicture);
  els.avatarImage?.addEventListener("error", () => {
    els.avatarImage.hidden = true;
    if (els.avatarFallback) els.avatarFallback.hidden = false;
  });
  els.form?.addEventListener("submit", submitSignin);
  els.providerButtons.forEach(button => button.addEventListener("click", startProviderSignin));
  els.dialog?.addEventListener("close", () => {
    els.form?.reset();
    if (els.error) { els.error.textContent = ""; els.error.hidden = true; }
  });
  void loadStatus();
  if (readProviderFlow()) void pollProviderSignin();
}

