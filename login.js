const form = document.getElementById("loginForm");
const usernameInput = document.getElementById("username");
const passwordInput = document.getElementById("password");
const errorEl = document.getElementById("loginError");
const loginBtn = document.getElementById("loginBtn");
const loginNote = document.getElementById("loginNote");
const showRegisterBtn = document.getElementById("showRegisterBtn");
const registerWrap = document.getElementById("registerWrap");
const gateForm = document.getElementById("gateForm");
const gatePassword = document.getElementById("gatePassword");
const gateBtn = document.getElementById("gateBtn");
const gateError = document.getElementById("gateError");
const registerForm = document.getElementById("registerForm");
const regUsername = document.getElementById("regUsername");
const regPassword = document.getElementById("regPassword");
const regBtn = document.getElementById("regBtn");
const regError = document.getElementById("regError");
const backLoginBtn = document.getElementById("backLoginBtn");

// Desktop apps remember the login in the system's safe store (Windows protected storage, Mac Keychain).
const jcInWinApp = !!(window.chrome && window.chrome.webview);
const jcInMacApp = !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.player);
const jcInApp = jcInWinApp || jcInMacApp;
function jcSendToApp(message) {
  try {
    if (jcInWinApp) window.chrome.webview.postMessage(message);
    else if (jcInMacApp) window.webkit.messageHandlers.player.postMessage(message);
  } catch (err) {}
}
window.__jcFillLogin = function (username, password) {
  try {
    if (username) usernameInput.value = username;
    if (password) passwordInput.value = password;
    if (usernameInput.value && passwordInput.value) loginBtn.focus();
  } catch (err) {}
};
if (jcInApp) setTimeout(() => jcSendToApp({ action: "getSavedLogin" }), 200);

// Where to go after login (keeps shared playlist links working).
const nextParam = new URLSearchParams(location.search).get("next") || "";
function nextUrl() {
  if (nextParam.startsWith("/") && !nextParam.startsWith("//") && !nextParam.startsWith("/login")) return nextParam;
  return "/index.html";
}

// If already logged in, go straight to the music.
fetch("/api/me")
  .then((res) => {
    if (res.ok) location.href = nextUrl();
  })
  .catch(() => {});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  errorEl.textContent = "";
  const username = usernameInput.value.trim();
  const password = passwordInput.value;
  if (!username || !password) {
    errorEl.textContent = "Enter your username and password.";
    return;
  }
  loginBtn.disabled = true;
  loginBtn.textContent = "Logging in…";
  try {
    const res = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      errorEl.textContent = data.error || "Could not log in.";
      return;
    }
    if (jcInApp) jcSendToApp({ action: "saveLogin", username, password });
    location.href = nextUrl();
  } catch (err) {
    errorEl.textContent = "Cannot reach the server.";
  } finally {
    loginBtn.disabled = false;
    loginBtn.textContent = "Log in";
  }
});

// ---- Create an account (needs the create-account password from the admin) ----

function showRegister(open) {
  registerWrap.hidden = !open;
  showRegisterBtn.hidden = open;
  form.hidden = open;
  loginNote.hidden = open;
  gateError.textContent = "";
  regError.textContent = "";
  errorEl.textContent = "";
  if (!open) {
    gateForm.hidden = false;
    registerForm.hidden = true;
    registerForm.reset();
    gateForm.reset();
  }
}

showRegisterBtn.addEventListener("click", () => {
  showRegister(true);
  gatePassword.focus();
});

backLoginBtn.addEventListener("click", () => {
  showRegister(false);
  usernameInput.focus();
});

gateForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  gateError.textContent = "";
  const accountPassword = gatePassword.value;
  if (!accountPassword) {
    gateError.textContent = "Enter the create-account password.";
    return;
  }
  gateBtn.disabled = true;
  gateBtn.textContent = "Checking…";
  try {
    const res = await fetch("/api/register/check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountPassword }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      gateError.textContent = data.error || "Could not check the password.";
      return;
    }
    gateForm.hidden = true;
    registerForm.hidden = false;
    regUsername.focus();
  } catch (err) {
    gateError.textContent = "Cannot reach the server.";
  } finally {
    gateBtn.disabled = false;
    gateBtn.textContent = "Continue";
  }
});

registerForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  regError.textContent = "";
  const username = regUsername.value.trim();
  const password = regPassword.value;
  if (!username || !password) {
    regError.textContent = "Enter a username and password.";
    return;
  }
  if (password.length < 6) {
    regError.textContent = "Password must have at least 6 characters.";
    return;
  }
  regBtn.disabled = true;
  regBtn.textContent = "Creating…";
  try {
    const res = await fetch("/api/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountPassword: gatePassword.value, username, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      regError.textContent = data.error || "Could not create the account.";
      return;
    }
    // Log in right away with the new account.
    const login = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    if (login.ok) {
      if (jcInApp) jcSendToApp({ action: "saveLogin", username, password });
      location.href = nextUrl();
      return;
    }
    showRegister(false);
    errorEl.textContent = "Account created. Log in with your new username and password.";
  } catch (err) {
    regError.textContent = "Cannot reach the server.";
  } finally {
    regBtn.disabled = false;
    regBtn.textContent = "Create account";
  }
});
