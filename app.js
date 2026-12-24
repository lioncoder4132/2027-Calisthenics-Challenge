const STORAGE_KEY = "calisthenics-2027-phase1";
const defaults = {
  name: "Benaiah",
  targets: { pushups: 5, pullups: 2, dips: 3, plank: 30 }
};

let state = loadState();

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved && saved.targets) return {
      name: typeof saved.name === "string" ? saved.name : defaults.name,
      targets: { ...defaults.targets, ...saved.targets }
    };
  } catch (error) {
    console.warn("Could not load saved demo profile:", error);
  }
  return structuredClone(defaults);
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

const $ = (id) => document.getElementById(id);
const exercises = [
  { key: "pushups", label: "Push-ups", unit: "reps", frequency: "DAILY", note: "Daily target", icon: "↗", style: "push" },
  { key: "pullups", label: "Pull-ups", unit: "reps / set", frequency: "3× / WEEK", note: "Strength session target", icon: "↑", style: "pull" },
  { key: "dips", label: "Parallel-bar dips", unit: "reps / set", frequency: "3× / WEEK", note: "Strength session target", icon: "⌁", style: "dips" },
  { key: "plank", label: "Plank", unit: "seconds", frequency: "3× / WEEK", note: "Strength session target", icon: "◷", style: "plank" }
];

function initial(value) {
  const trimmed = (value || "?").trim();
  return trimmed ? trimmed.charAt(0).toUpperCase() : "?";
}

function render() {
  $("profile-name").textContent = state.name;
  $("display-name").value = state.name;
  $("profile-avatar").textContent = initial(state.name);
  $("profile-initial").textContent = initial(state.name);
  $("top-avatar").textContent = initial(state.name);

  $("target-cards").innerHTML = exercises.map(ex => `
    <article class="exercise-card">
      <div class="exercise-top"><span class="exercise-icon ${ex.style}">${ex.icon}</span><span class="frequency ${ex.key === "pushups" ? "daily" : ""}">${ex.frequency}</span></div>
      <div class="exercise-name">${ex.label}</div>
      <div class="exercise-value">${state.targets[ex.key]} <small>${ex.unit}</small></div>
      <div class="exercise-note">${ex.note}</div>
    </article>`).join("");

  $("profile-target-list").innerHTML = exercises.map(ex => `
    <div class="target-row"><span>${ex.label}</span><span>${state.targets[ex.key]} ${ex.unit}</span></div>
  `).join("");

  renderWeek();
}

function renderWeek() {
  const days = [
    ["MON", "Strength", true], ["TUE", "Recovery", false],
    ["WED", "Strength", true], ["THU", "Recovery", false],
    ["FRI", "Strength", true], ["SAT", "Optional", false],
    ["SUN", "Rest", false]
  ];
  $("week-strip").innerHTML = days.map((d, i) => `
    <div class="week-day ${d[2] ? "strength" : ""} ${i === 3 ? "today" : ""}">
      <strong>${d[0]}</strong><small>${d[1]}</small><i class="day-dot"></i>
    </div>`).join("");
}

function openTargets() {
  $("target-pushups").value = state.targets.pushups;
  $("target-pullups").value = state.targets.pullups;
  $("target-dips").value = state.targets.dips;
  $("target-plank").value = state.targets.plank;
  $("targets-modal").classList.add("open");
  $("targets-modal").setAttribute("aria-hidden", "false");
  $("target-pushups").focus();
}

function closeTargets() {
  $("targets-modal").classList.remove("open");
  $("targets-modal").setAttribute("aria-hidden", "true");
}

let toastTimer;
function toast(message) {
  const el = $("toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2400);
}

function navigate(page) {
  document.querySelectorAll(".page").forEach(p => p.classList.toggle("active", p.id === `page-${page}`));
  document.querySelectorAll("[data-page]").forEach(btn => btn.classList.toggle("active", btn.dataset.page === page));
  const names = { dashboard: "Dashboard", leaderboard: "Leaderboard", progress: "Progress", profile: "Profile" };
  $("breadcrumb-current").textContent = names[page] || "Dashboard";
  window.scrollTo({ top: 0, behavior: "smooth" });
}

document.querySelectorAll("[data-page]").forEach(btn => btn.addEventListener("click", () => navigate(btn.dataset.page)));
["edit-targets", "edit-targets-hero", "edit-targets-profile"].forEach(id => $(id).addEventListener("click", openTargets));
$("close-modal").addEventListener("click", closeTargets);
$("cancel-modal").addEventListener("click", closeTargets);
$("targets-modal").addEventListener("click", e => { if (e.target === $("targets-modal")) closeTargets(); });
document.addEventListener("keydown", e => { if (e.key === "Escape") closeTargets(); });

$("targets-form").addEventListener("submit", e => {
  e.preventDefault();
  const next = {
    pushups: Number($("target-pushups").value),
    pullups: Number($("target-pullups").value),
    dips: Number($("target-dips").value),
    plank: Number($("target-plank").value)
  };
  if (Object.values(next).some(v => !Number.isFinite(v) || v <= 0)) {
    toast("Please enter valid targets.");
    return;
  }
  state.targets = next;
  saveState();
  render();
  closeTargets();
  toast("Your targets have been saved.");
});

$("save-profile").addEventListener("click", () => {
  const name = $("display-name").value.trim();
  if (!name) {
    toast("Please enter a display name.");
    $("display-name").focus();
    return;
  }
  state.name = name.slice(0, 32);
  saveState();
  render();
  toast("Profile saved.");
});
$("view-profile").addEventListener("click", () => navigate("profile"));
$("top-avatar").addEventListener("click", () => navigate("profile"));

render();
