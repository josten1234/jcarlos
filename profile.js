const profileForm = document.getElementById("profileForm");
const displayNameInput = document.getElementById("displayName");
const bioInput = document.getElementById("bio");
const avatarFile = document.getElementById("avatarFile");
const avatarPreview = document.getElementById("avatarPreview");
const avatarFallback = document.getElementById("avatarFallback");
const removeAvatarBtn = document.getElementById("removeAvatarBtn");
const profileUsername = document.getElementById("profileUsername");
const saveProfileBtn = document.getElementById("saveProfileBtn");
const profileMsg = document.getElementById("profileMsg");
const changeUsernameBtn = document.getElementById("changeUsernameBtn");
const passwordForm = document.getElementById("passwordForm");
const currentPassword = document.getElementById("currentPassword");
const newPassword = document.getElementById("newPassword");
const confirmPassword = document.getElementById("confirmPassword");
const changePasswordBtn = document.getElementById("changePasswordBtn");
const passwordMsg = document.getElementById("passwordMsg");

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const MAX_IMAGE = 2 * 1024 * 1024;

let selectedAvatar = null; // { base64, type }

function flash(el, text, kind) {
  el.textContent = text;
  el.className = "form-msg" + (kind ? " " + kind : "");
}

function showAvatar(user) {
  if (user.avatar_url) {
    avatarPreview.src = user.avatar_url;
    avatarPreview.hidden = false;
    avatarFallback.hidden = true;
    removeAvatarBtn.hidden = false;
  } else {
    avatarPreview.hidden = true;
    avatarPreview.removeAttribute("src");
    avatarFallback.hidden = false;
    avatarFallback.textContent = (user.display_name || user.username || "?").trim().charAt(0).toUpperCase();
    removeAvatarBtn.hidden = true;
  }
}

function fillForm(user) {
  profileUsername.textContent = user.username;
  displayNameInput.value = user.display_name || user.username;
  bioInput.value = user.bio || "";
  selectedAvatar = null;
  avatarFile.value = "";
  showAvatar(user);
}

function readBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error("Could not read the image."));
    reader.readAsDataURL(file);
  });
}

avatarFile.addEventListener("change", async () => {
  flash(profileMsg, "", "");
  const file = avatarFile.files[0];
  if (!file) {
    selectedAvatar = null;
    return;
  }
  if (!IMAGE_TYPES.includes(file.type)) {
    flash(profileMsg, "Avatar must be a PNG, JPEG, WebP or GIF image.", "error");
    avatarFile.value = "";
    selectedAvatar = null;
    return;
  }
  if (file.size > MAX_IMAGE) {
    flash(profileMsg, "Avatar must be 2 MB or smaller.", "error");
    avatarFile.value = "";
    selectedAvatar = null;
    return;
  }
  try {
    const base64 = await readBase64(file);
    selectedAvatar = { base64, type: file.type };
    avatarPreview.src = "data:" + file.type + ";base64," + base64;
    avatarPreview.hidden = false;
    avatarFallback.hidden = true;
    removeAvatarBtn.hidden = true;
  } catch (err) {
    flash(profileMsg, err.message || "Could not read the image.", "error");
  }
});

async function saveProfile(payload, okText) {
  saveProfileBtn.disabled = true;
  saveProfileBtn.textContent = "Saving…";
  try {
    const res = await fetch("/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      flash(profileMsg, data.error || "Could not save your profile.", "error");
      return false;
    }
    const user = await NW.refresh();
    fillForm(user);
    flash(profileMsg, okText, "success");
    return true;
  } catch (err) {
    flash(profileMsg, "Cannot reach the server.", "error");
    return false;
  } finally {
    saveProfileBtn.disabled = false;
    saveProfileBtn.textContent = "Save profile";
  }
}

profileForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  flash(profileMsg, "", "");
  const payload = {
    displayName: displayNameInput.value.trim(),
    bio: bioInput.value.trim(),
  };
  if (selectedAvatar) {
    payload.avatarBase64 = selectedAvatar.base64;
    payload.avatarType = selectedAvatar.type;
  }
  await saveProfile(payload, "Profile saved.");
});

removeAvatarBtn.addEventListener("click", async () => {
  flash(profileMsg, "", "");
  await saveProfile(
    { displayName: displayNameInput.value.trim(), bio: bioInput.value.trim(), removeAvatar: true },
    "Avatar removed."
  );
});

changeUsernameBtn.addEventListener("click", async () => {
  flash(profileMsg, "", "");
  const minLen = NW.user && NW.user.role === "admin" ? 2 : 3;
  const values = await NW.dialog({
    title: "Change username",
    text: `Use ${minLen} to 24 letters, numbers or _. From now on you log in with the new username. Your tracks stay on your account.`,
    okText: "Change username",
    required: true,
    fields: [
      { name: "username", label: "New username", value: NW.user ? NW.user.username : "", maxlength: 24 },
    ],
  });
  if (!values) return;
  changeUsernameBtn.disabled = true;
  try {
    const res = await fetch("/api/profile/username", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: values.username }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      flash(profileMsg, data.error || "Could not change the username.", "error");
      return;
    }
    const user = await NW.refresh();
    profileUsername.textContent = user.username;
    flash(profileMsg, `Username changed to "${user.username}". Use it the next time you log in.`, "success");
  } catch (err) {
    flash(profileMsg, "Cannot reach the server.", "error");
  } finally {
    changeUsernameBtn.disabled = false;
  }
});

passwordForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  flash(passwordMsg, "", "");
  const current = currentPassword.value;
  const next = newPassword.value;
  const confirm = confirmPassword.value;
  if (!current || !next) {
    flash(passwordMsg, "Enter your current password and a new password.", "error");
    return;
  }
  if (next.length < 6) {
    flash(passwordMsg, "New password must have at least 6 characters.", "error");
    return;
  }
  if (next !== confirm) {
    flash(passwordMsg, "The two new passwords do not match.", "error");
    return;
  }
  changePasswordBtn.disabled = true;
  changePasswordBtn.textContent = "Changing…";
  try {
    const res = await fetch("/api/profile/password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currentPassword: current, newPassword: next }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      flash(passwordMsg, data.error || "Could not change the password.", "error");
      return;
    }
    passwordForm.reset();
    flash(passwordMsg, "Password changed.", "success");
  } catch (err) {
    flash(passwordMsg, "Cannot reach the server.", "error");
  } finally {
    changePasswordBtn.disabled = false;
    changePasswordBtn.textContent = "Change password";
  }
});

async function init() {
  const user = await NW.ready;
  if (!user) return;
  const studioNav = document.getElementById("studioNav");
  const adminNav = document.getElementById("adminNav");
  if (studioNav) studioNav.hidden = !(user.role === "artist" || user.role === "admin");
  if (adminNav) adminNav.hidden = user.role !== "admin";
  fillForm(user);
}

init();
