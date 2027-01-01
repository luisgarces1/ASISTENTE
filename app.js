const MODEL = "gemini-3.5-flash-lite";
const $ = (id) => document.getElementById(id);

let currentAudioBlob = null;
let currentQuiz = [];
let userAnswers = {};
let flashcards = [];
let fcIndex = 0;
let fcFlipped = false;
let mediaRecorder = null;
let audioChunks = [];

function setStatus(msg) {
  $("status-bar").textContent = msg;
}

function getKey() {
  const key = localStorage.getItem("GEMINI_API_KEY") || "";
  if (!key) {
    alert("Configura tu GEMINI_API_KEY en la pestaña Configuración.");
    throw new Error("Falta API Key");
  }
  return key;
}

// Hamburger menu & Tabs
$("menu-btn").addEventListener("click", () => {
  $("nav-menu").classList.toggle("open");
});

document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (btn.dataset.tab === "settings") {
      const pass = prompt("Ingresa la contraseña para acceder a Configuración:");
      if (pass !== "Ricoypoderoso1") {
        if (pass !== null) alert("Contraseña incorrecta.");
        return;
      }
    }
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    $(`tab-${btn.dataset.tab}`).classList.add("active");
    $("nav-menu").classList.remove("open");
  });
});

// Settings
$("api-key-input").value = localStorage.getItem("GEMINI_API_KEY") || "";
$("save-key-btn").addEventListener("click", () => {
  localStorage.setItem("GEMINI_API_KEY", $("api-key-input").value.trim());
  alert("Clave guardada.");
});

// Gemini Helpers
function sanitizeHttpUrl(raw) {
  if (!raw || typeof raw !== "string") return "";
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === "http:" || parsed.protocol === "https:") return parsed.href;
  } catch {
    // Ignore invalid URLs
  }
  return "";
}

async function callGemini(parts, jsonMode = false) {
  const key = getKey();
  const body = { contents: [{ parts }] };
  if (jsonMode) body.generationConfig = { responseMimeType: "application/json" };
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${key}`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || "Error en Gemini");
  return data.candidates?.[0]?.content?.parts?.[0]?.text || "";
}

async function callGeminiWithSearch(parts) {
  const key = getKey();
  const body = {
    contents: [{ parts }],
    tools: [{ googleSearch: {} }],
  };
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${key}`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || "Error en Gemini con búsqueda");
  const candidate = data.candidates?.[0];
  const text = (candidate?.content?.parts || [])
    .map((p) => p.text || "")
    .join("\n")
    .trim();
  const chunks = candidate?.groundingMetadata?.groundingChunks || [];
  const seen = new Set();
  const groundingLinks = [];
  chunks.forEach((c) => {
    const url = sanitizeHttpUrl(c?.web?.uri);
    if (!url || seen.has(url)) return;
    seen.add(url);
    groundingLinks.push({
      title: (c?.web?.title || "").trim() || new URL(url).hostname,
      url,
    });
  });
  return { text, groundingLinks };
}

async function uploadFileToGemini(blob, displayName = "archivo_estudio", mimeType = "") {
  const key = getKey();
  const resolvedType = mimeType || blob.type || "application/octet-stream";
  const startRes = await fetch(
    `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${key}`,
    {
      method: "POST",
      headers: {
        "X-Goog-Upload-Protocol": "resumable",
        "X-Goog-Upload-Command": "start",
        "X-Goog-Upload-Header-Content-Length": blob.size,
        "X-Goog-Upload-Header-Content-Type": resolvedType,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ file: { display_name: displayName } }),
    }
  );
  if (!startRes.ok) {
    const errData = await startRes.json().catch(() => ({}));
    throw new Error(errData.error?.message || "Error iniciando subida a Gemini");
  }
  const uploadUrl = startRes.headers.get("X-Goog-Upload-URL");
  if (!uploadUrl) throw new Error("No se obtuvo URL de subida de Gemini");
  const upRes = await fetch(uploadUrl, {
    method: "POST",
    headers: {
      "Content-Length": blob.size,
      "X-Goog-Upload-Offset": "0",
      "X-Goog-Upload-Command": "upload, finalize",
    },
    body: blob,
  });
  const fileInfo = await upRes.json();
  if (!upRes.ok || !fileInfo?.file?.uri) {
    throw new Error(fileInfo?.error?.message || "Error subiendo archivo a Gemini");
  }
  return fileInfo.file.uri;
}

async function uploadAudioToGemini(blob) {
  return uploadFileToGemini(blob, "clase_audio", blob.type || "audio/webm");
}

// Recording
$("rec-btn").addEventListener("click", async () => {
  if (!mediaRecorder || mediaRecorder.state === "inactive") {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    audioChunks = [];
    mediaRecorder = new MediaRecorder(stream);
    mediaRecorder.ondataavailable = (e) => audioChunks.push(e.data);
    mediaRecorder.onstop = () => {
      currentAudioBlob = new Blob(audioChunks, { type: "audio/webm" });
      const subj = ($("subject-input").value.trim() || "general").replace(/[^a-zA-Z0-9_-]/g, "_");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(currentAudioBlob);
      a.download = `${subj}_clase_${Date.now()}.webm`;
      a.click();
      setStatus("Grabación guardada en Descargas/SD");
    };
    mediaRecorder.start();
    $("rec-btn").textContent = "Detener grabación";
    $("rec-btn").classList.replace("primary", "danger");
    setStatus("Grabando...");
  } else {
    mediaRecorder.stop();
    mediaRecorder.stream.getTracks().forEach((t) => t.stop());
    $("rec-btn").textContent = "Iniciar grabación";
    $("rec-btn").classList.replace("danger", "primary");
  }
});

$("audio-file").addEventListener("change", (e) => {
  if (e.target.files[0]) {
    currentAudioBlob = e.target.files[0];
    setStatus(`Audio: ${currentAudioBlob.name}`);
  }
});

// Summaries
$("sum-audio-btn").addEventListener("click", async () => {
  if (!currentAudioBlob) return alert("Primero graba o carga un audio.");
  try {
    setStatus("Subiendo audio a Gemini...");
    const uri = await uploadAudioToGemini(currentAudioBlob);
    setStatus("Generando resumen...");
    const text = await callGemini([
      { file_data: { mime_type: currentAudioBlob.type || "audio/webm", file_uri: uri } },
      { text: "Genera un resumen claro y estructurado en español con tema principal, puntos clave, definiciones y temas para estudiar. Sin saludos." },
    ]);
    $("summary-edit").value = text;
    setStatus("Resumen listo");
  } catch (err) {
    setStatus("Error");
    alert(err.message);
  }
});

$("yt-btn").addEventListener("click", async () => {
  const url = $("yt-input").value.trim();
  if (!url) return alert("Pega un link de YouTube.");
  try {
    setStatus("Analizando YouTube...");
    const text = await callGemini([
      { file_data: { mime_type: "video/*", file_uri: url } },
      { text: "Genera un resumen claro y estructurado en español con tema principal, puntos clave, definiciones y temas para estudiar. Sin saludos." },
    ]);
    $("summary-edit").value = text;
    setStatus("Resumen listo");
  } catch (err) {
    setStatus("Error");
    alert(err.message);
  }
});

// TTS
$("speak-btn").addEventListener("click", () => {
  if (speechSynthesis.speaking) {
    speechSynthesis.cancel();
    $("speak-btn").textContent = "Escuchar resumen";
    return;
  }
  const clean = $("summary-edit").value.replace(/[*_`#]+/g, "").replace(/-{3,}/g, "");
  if (!clean.trim()) return;
  const utter = new SpeechSynthesisUtterance(clean);
  utter.lang = "es-ES";
  utter.onend = () => ($("speak-btn").textContent = "Escuchar resumen");
  $("speak-btn").textContent = "Detener voz";
  speechSynthesis.speak(utter);
});

// Quiz
function renderQuiz(quiz) {
  currentQuiz = quiz;
  userAnswers = {};
  const box = $("quiz-container");
  box.innerHTML = "";
  quiz.forEach((q, idx) => {
    const div = document.createElement("div");
    div.className = "quiz-q";
    div.innerHTML = `<strong>${idx + 1}. ${q.question}</strong>`;
    q.options.forEach((opt, oIdx) => {
      const label = document.createElement("label");
      label.className = "quiz-opt";
      label.textContent = opt;
      label.addEventListener("click", () => {
        userAnswers[idx] = oIdx;
        div.querySelectorAll(".quiz-opt").forEach((el) => el.classList.remove("correct", "wrong"));
        label.classList.add(oIdx === q.correct_index ? "correct" : "wrong");
      });
      div.appendChild(label);
    });
    box.appendChild(div);
  });
}

$("quiz-btn").addEventListener("click", async () => {
  const src = $("summary-edit").value.trim();
  if (!src) return alert("Primero genera o pega un resumen.");
  try {
    setStatus("Generando test...");
    const raw = await callGemini(
      [{ text: `Genera ${$("num-questions").value} preguntas de opción múltiple en español en JSON: [{"question":"...","options":["A","B","C","D"],"correct_index":0,"explanation":"..."}]. Contenido:\n${src}` }],
      true
    );
    renderQuiz(JSON.parse(raw));
    setStatus("Test listo");
  } catch (err) {
    setStatus("Error");
    alert(err.message);
  }
});

$("results-btn").addEventListener("click", async () => {
  if (!currentQuiz.length) return alert("Primero genera un test.");
  let ok = 0, bad = 0;
  const wrong = [];
  const lines = currentQuiz.map((q, i) => {
    if (userAnswers[i] === q.correct_index) ok++;
    else { bad++; wrong.push(q.question); }
    return `${i + 1}. ${q.options[q.correct_index]} — ${q.explanation}`;
  });
  setStatus("Generando recomendaciones...");
  const tips = await callGemini([{ text: `El estudiante falló estas preguntas: ${wrong.join("; ")}. Dale consejos breves en español sobre qué repasar del resumen:\n${$("summary-edit").value}` }]);
  $("results-score").textContent = `Correctas: ${ok} | Incorrectas: ${bad}`;
  $("results-text").value = `${lines.join("\n")}\n\nCómo mejorar:\n${tips}`;
  $("results-modal").classList.remove("hidden");
  setStatus("Listo");
});

$("results-close").addEventListener("click", () => {
  speechSynthesis.cancel();
  $("results-modal").classList.add("hidden");
});
$("results-speak").addEventListener("click", () => {
  if (speechSynthesis.speaking) return speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance($("results-text").value.replace(/[*_`#]+/g, ""));
  u.lang = "es-ES";
  speechSynthesis.speak(u);
});

// Flashcards, Tutor & Open Questions
$("fc-gen-btn").addEventListener("click", async () => {
  const src = $("summary-edit").value.trim();
  if (!src) return alert("Primero genera un resumen.");
  setStatus("Generando flashcards...");
  const raw = await callGemini([{ text: `Genera 8 flashcards en español en JSON: [{"front":"...","back":"..."}]. Contenido:\n${src}` }], true);
  flashcards = JSON.parse(raw);
  fcIndex = 0; fcFlipped = false;
  updateFC();
  setStatus("Flashcards listas");
});

function updateFC() {
  if (!flashcards.length) return;
  const c = flashcards[fcIndex];
  $("fc-display").textContent = `[${fcIndex + 1}/${flashcards.length}] ${fcFlipped ? c.back : c.front}`;
}
$("fc-flip").addEventListener("click", () => { fcFlipped = !fcFlipped; updateFC(); });
$("fc-prev").addEventListener("click", () => { if (flashcards.length) { fcIndex = (fcIndex - 1 + flashcards.length) % flashcards.length; fcFlipped = false; updateFC(); } });
$("fc-next").addEventListener("click", () => { if (flashcards.length) { fcIndex = (fcIndex + 1) % flashcards.length; fcFlipped = false; updateFC(); } });

$("tutor-btn").addEventListener("click", async () => {
  const q = $("tutor-input").value.trim();
  if (!q) return;
  setStatus("Consultando al tutor...");
  $("tutor-output").value = await callGemini([{ text: `Responde en español basándote en:\n${$("summary-edit").value}\n\nPregunta: ${q}` }]);
  setStatus("Listo");
});

$("open-gen-btn").addEventListener("click", async () => {
  const src = $("summary-edit").value.trim();
  if (!src) return;
  setStatus("Generando preguntas abiertas...");
  const raw = await callGemini([{ text: `Genera 3 preguntas abiertas de examen en español en JSON: ["..."]. Contenido:\n${src}` }], true);
  const qs = JSON.parse(raw);
  $("open-select").innerHTML = qs.map((q) => `<option>${q}</option>`).join("");
  setStatus("Listo");
});

$("grade-btn").addEventListener("click", async () => {
  const q = $("open-select").value, a = $("open-answer").value.trim();
  if (!q || !a) return;
  setStatus("Calificando...");
  $("open-feedback").value = await callGemini([{ text: `Califica sobre 10 en español.\nResumen:\n${$("summary-edit").value}\nPregunta: ${q}\nRespuesta: ${a}` }]);
  setStatus("Listo");
});

// Sessions (localStorage)
let supportDocsCache = [];

function getSessions() { return JSON.parse(localStorage.getItem("STUDY_SESSIONS") || "[]"); }
function saveSessions(list) { localStorage.setItem("STUDY_SESSIONS", JSON.stringify(list)); renderSessions(); }

$("save-btn").addEventListener("click", () => {
  const list = getSessions();
  list.unshift({
    id: Date.now(),
    subject: $("subject-input").value.trim() || "General",
    date: new Date().toLocaleString(),
    summary: $("summary-edit").value,
    quiz: currentQuiz,
  });
  saveSessions(list);
  setStatus("Sesión guardada");
});

function openMaterialsForSession(sessionId) {
  const sid = String(sessionId);
  if ($("doc-session-select")) $("doc-session-select").value = sid;
  if ($("doc-filter-session")) $("doc-filter-session").value = sid;
  if ($("rec-session-select")) $("rec-session-select").value = sid;
  document.querySelector('[data-tab="materials"]').click();
  if (typeof renderSupportDocs === "function") renderSupportDocs();
  if (typeof renderSavedRecommendationsForCurrentTarget === "function") {
    renderSavedRecommendationsForCurrentTarget();
  }
}

function renderSessions() {
  const list = getSessions();
  const filterSelect = $("subject-filter");
  const filter = filterSelect.value;
  const subjects = [...new Set(list.map((s) => s.subject))];

  const filterOpts = [new Option("Todas las materias", "")];
  subjects.forEach((subj) => {
    const opt = new Option(subj, subj, false, subj === filter);
    filterOpts.push(opt);
  });
  filterSelect.replaceChildren(...filterOpts);

  const box = $("sessions-list");
  const rows = [];
  list.filter((s) => !filter || s.subject === filter).forEach((s) => {
    const docCount = supportDocsCache.filter((d) => d.sessionId === String(s.id)).length;
    const row = document.createElement("div");
    row.className = "session-item";

    const label = document.createElement("label");
    label.className = "row-inline";
    const chk = document.createElement("input");
    chk.type = "checkbox";
    chk.className = "comb-chk";
    chk.value = String(s.id);
    chk.style.width = "auto";
    label.append(chk, document.createTextNode(` [${s.subject}] ${s.date}`));

    if (docCount > 0) {
      const badge = document.createElement("span");
      badge.className = "badge badge-session";
      badge.textContent = `${docCount} ${docCount === 1 ? "apoyo" : "apoyos"}`;
      label.append(badge);
    }

    const actions = document.createElement("div");
    actions.className = "row-inline";

    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "btn primary open-s";
    openBtn.textContent = "Abrir";
    openBtn.addEventListener("click", () => {
      $("subject-input").value = s.subject;
      $("summary-edit").value = s.summary;
      renderQuiz(s.quiz || []);
      document.querySelector('[data-tab="study"]').click();
    });

    const matBtn = document.createElement("button");
    matBtn.type = "button";
    matBtn.className = "btn mat-s";
    matBtn.textContent = "Apoyos";
    matBtn.addEventListener("click", () => openMaterialsForSession(s.id));

    const expBtn = document.createElement("button");
    expBtn.type = "button";
    expBtn.className = "btn exp-s";
    expBtn.textContent = "Exportar";
    expBtn.addEventListener("click", () => {
      const payload = { created_at: s.date, subject: s.subject, summary: s.summary, quiz: s.quiz || [] };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      const url = URL.createObjectURL(blob);
      a.href = url;
      const subj = (s.subject || "general").replace(/[^a-zA-Z0-9_-]/g, "_");
      a.download = `${subj}_sesion_${s.id}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn del-s";
    delBtn.textContent = "Borrar";
    delBtn.addEventListener("click", () => saveSessions(getSessions().filter((x) => x.id !== s.id)));

    actions.append(openBtn, matBtn, expBtn, delBtn);
    row.append(label, actions);
    rows.push(row);
  });

  if (!rows.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "Aún no hay sesiones guardadas.";
    box.replaceChildren(empty);
  } else {
    box.replaceChildren(...rows);
  }

  if (typeof syncMaterialSessionSelects === "function") {
    syncMaterialSessionSelects();
  }
}

$("subject-filter").addEventListener("change", renderSessions);

$("import-json").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    const list = getSessions();
    list.unshift({
      id: Date.now(),
      subject: (parsed.subject || "Importada").trim(),
      date: parsed.created_at || parsed.date || new Date().toLocaleString(),
      summary: parsed.summary || "",
      quiz: Array.isArray(parsed.quiz) ? parsed.quiz : [],
    });
    saveSessions(list);
    setStatus(`Sesión importada: ${file.name}`);
  } catch {
    alert("El archivo JSON no tiene un formato de sesión válido.");
  } finally {
    e.target.value = "";
  }
});

$("combine-btn").addEventListener("click", async () => {
  const ids = [...document.querySelectorAll(".comb-chk:checked")].map((c) => Number(c.value));
  if (ids.length < 2) return alert("Selecciona al menos 2 sesiones.");
  const selected = getSessions().filter((s) => ids.includes(s.id));
  setStatus(`Combinando ${selected.length} clases...`);
  const text = await callGemini([{ text: `Integra estos resúmenes en uno solo en español:\n${selected.map((s, i) => `Clase ${i + 1}:\n${s.summary}`).join("\n---\n")}` }]);
  $("summary-edit").value = text;
  renderQuiz([]);
  document.querySelector('[data-tab="study"]').click();
  setStatus("Resumen combinado listo");
});

$("pdf-btn").addEventListener("click", () => window.print());
renderSessions();

const sugBtn = $("sug-mat-btn");
if (sugBtn) {
  sugBtn.addEventListener("click", async () => {
    const src = $("summary-edit").value.trim();
    if (!src) return alert("Primero genera o pega un resumen en Clase y Estudio.");
    setStatus("Buscando material de apoyo...");
    $("sug-mat-output").value = await callGemini([{ text: `Con base en este resumen de clase, sugiere en español libros, artículos, lecturas y enlaces directos listos para abrir (reemplazando espacios con +): https://es.wikipedia.org/w/index.php?search=tema , https://search.scielo.org/?q=tema y https://www.youtube.com/results?search_query=tema. Sin saludos:\n\n${src}` }]);
    setStatus("Material de apoyo listo");
  });
}

// Recordatorios
let remRecorder = null;
let remChunks = [];

function getReminders() { return JSON.parse(localStorage.getItem("STUDY_REMINDERS") || "[]"); }
function saveReminders(list) { localStorage.setItem("STUDY_REMINDERS", JSON.stringify(list)); renderReminders(); }

let alarmLoop = null;

function stopReminderAlarm() {
  if (alarmLoop) {
    clearInterval(alarmLoop);
    alarmLoop = null;
  }
  if ("vibrate" in navigator) navigator.vibrate(0);
  speechSynthesis.cancel();
  $("alarm-modal").classList.add("hidden");
}

$("alarm-stop").addEventListener("click", stopReminderAlarm);

function triggerReminderAlarm(msg) {
  if ("Notification" in window && Notification.permission === "granted") {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.ready.then((reg) => {
        reg.showNotification("Recordatorio", {
          body: msg,
          icon: "/icon-192.png",
          vibrate: [1500, 300, 1500],
          requireInteraction: true,
        });
      });
    } else {
      new Notification("Recordatorio", { body: msg, icon: "/icon-192.png" });
    }
  }
  $("alarm-msg").textContent = msg;
  $("alarm-modal").classList.remove("hidden");

  const playOnce = () => {
    if ("vibrate" in navigator) navigator.vibrate([1500, 300, 1500]);
    if (!speechSynthesis.speaking) {
      const u = new SpeechSynthesisUtterance(`Está sonando tu teléfono. ${msg}`);
      u.lang = "es-ES";
      speechSynthesis.speak(u);
    }
  };
  playOnce();
  if (alarmLoop) clearInterval(alarmLoop);
  alarmLoop = setInterval(playOnce, 4000);
}

function checkDueReminders() {
  const now = Date.now();
  const list = getReminders();
  const remaining = [];
  list.forEach((r) => {
    if (now >= r.triggerAt) triggerReminderAlarm(r.message);
    else remaining.push(r);
  });
  if (remaining.length !== list.length) saveReminders(remaining);
}

setInterval(checkDueReminders, 5000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) checkDueReminders();
});

function renderReminders() {
  const box = $("reminders-list");
  if (!box) return;
  box.innerHTML = "";
  getReminders().forEach((r) => {
    const row = document.createElement("div");
    row.className = "session-item";
    const dt = new Date(r.triggerAt);
    row.innerHTML = `<span>${r.message} (${dt.toLocaleString()})</span>
      <div class="row-inline">
        <button class="btn edit-r">Editar</button>
        <button class="btn danger del-r">Borrar</button>
      </div>`;
    row.querySelector(".edit-r").onclick = () => {
      const nuevo = prompt("Editar mensaje del recordatorio:", r.message);
      if (nuevo === null || !nuevo.trim()) return;
      const pad = (n) => String(n).padStart(2, "0");
      const defDt = `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())} ${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
      const nuevaFecha = prompt("Editar fecha y hora (AAAA-MM-DD HH:MM):", defDt);
      let triggerAt = r.triggerAt;
      if (nuevaFecha !== null && nuevaFecha.trim()) {
        const parsed = new Date(nuevaFecha.trim().replace(" ", "T"));
        if (!isNaN(parsed.getTime())) triggerAt = parsed.getTime();
      }
      const list = getReminders().map((x) => (x.id === r.id ? { ...x, message: nuevo.trim(), triggerAt } : x));
      saveReminders(list);
    };
    row.querySelector(".del-r").onclick = () => saveReminders(getReminders().filter((x) => x.id !== r.id));
    box.appendChild(row);
  });
}

async function createReminderFromParts(parts) {
  if ("Notification" in window && Notification.permission === "default") {
    await Notification.requestPermission();
  }
  setStatus("Interpretando recordatorio...");
  const raw = await callGemini(
    [...parts, { text: 'Extrae el recordatorio en JSON: {"message":"texto breve","delay_minutes":120}. Si dice horas, conviértelo a minutos.' }],
    true
  );
  const parsed = JSON.parse(raw);
  const mins = Math.max(1, Number(parsed.delay_minutes) || 1);
  const rem = { id: Date.now(), message: parsed.message || "Recordatorio", triggerAt: Date.now() + mins * 60000 };
  const list = getReminders();
  list.push(rem);
  saveReminders(list);
  setStatus(`Recordatorio en ${mins} min`);
}

$("rem-add-btn").addEventListener("click", () => {
  const txt = $("rem-text").value.trim();
  if (txt) createReminderFromParts([{ text: txt }]);
});

$("rem-rec-btn").addEventListener("click", async () => {
  if (!remRecorder || remRecorder.state === "inactive") {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    remChunks = [];
    remRecorder = new MediaRecorder(stream);
    remRecorder.ondataavailable = (e) => remChunks.push(e.data);
    remRecorder.onstop = async () => {
      const blob = new Blob(remChunks, { type: "audio/webm" });
      const uri = await uploadAudioToGemini(blob);
      await createReminderFromParts([{ file_data: { mime_type: "audio/webm", file_uri: uri } }]);
    };
    remRecorder.start();
    $("rem-rec-btn").textContent = "Detener nota";
    $("rem-rec-btn").classList.replace("primary", "danger");
  } else {
    remRecorder.stop();
    remRecorder.stream.getTracks().forEach((t) => t.stop());
    $("rem-rec-btn").textContent = "Grabar nota de voz";
    $("rem-rec-btn").classList.replace("danger", "primary");
  }
});

checkDueReminders();
renderReminders();

// ==========================================
// MATERIAL DE APOYO (PDF / Word + Enlaces IA)
// ==========================================
const DOCS_DB_NAME = "AsistenteStudyDB";
const DOCS_DB_VERSION = 1;
const DOCS_STORE_NAME = "support_docs";
const SUPPORT_RECS_KEY = "STUDY_SUPPORT_RECS";

let pendingDocFiles = [];
let pendingRecFile = null;

function openDocsDB() {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) {
      reject(new Error("Este navegador no soporta IndexedDB para guardar documentos."));
      return;
    }
    const req = indexedDB.open(DOCS_DB_NAME, DOCS_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DOCS_STORE_NAME)) {
        const store = db.createObjectStore(DOCS_STORE_NAME, { keyPath: "id" });
        store.createIndex("sessionId", "sessionId", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Error abriendo la base de datos local."));
  });
}

async function getAllSupportDocs() {
  const db = await openDocsDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DOCS_STORE_NAME, "readonly");
    const req = tx.objectStore(DOCS_STORE_NAME).getAll();
    req.onsuccess = () => {
      const items = (req.result || []).toSorted((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      resolve(items);
    };
    req.onerror = () => reject(req.error);
  });
}

async function saveSupportDoc(doc) {
  const db = await openDocsDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DOCS_STORE_NAME, "readwrite");
    tx.objectStore(DOCS_STORE_NAME).put(doc);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function deleteSupportDoc(id) {
  const db = await openDocsDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DOCS_STORE_NAME, "readwrite");
    tx.objectStore(DOCS_STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function getFileExtension(name = "") {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

function isSupportedSupportDoc(file) {
  const ext = getFileExtension(file?.name || "");
  return ext === "pdf" || ext === "docx" || ext === "doc";
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function extractDocxText(blob) {
  try {
    const buffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);

    // Find End of Central Directory (EOCD) signature 0x06054b50
    let eocdOffset = -1;
    const minOffset = Math.max(0, bytes.length - 65557);
    for (let i = bytes.length - 22; i >= minOffset; i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset < 0) return "";

    const cdSize = view.getUint32(eocdOffset + 12, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);
    const decoder = new TextDecoder("utf-8");

    let ptr = cdOffset;
    const cdEnd = cdOffset + cdSize;
    while (ptr + 46 <= cdEnd && ptr + 46 <= bytes.length) {
      if (view.getUint32(ptr, true) !== 0x02014b50) break;
      const compressionMethod = view.getUint16(ptr + 10, true);
      const compressedSize = view.getUint32(ptr + 20, true);
      const nameLen = view.getUint16(ptr + 28, true);
      const extraLen = view.getUint16(ptr + 30, true);
      const commentLen = view.getUint16(ptr + 32, true);
      const localHeaderOffset = view.getUint32(ptr + 42, true);
      const entryName = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));

      if (entryName === "word/document.xml") {
        if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) return "";
        const localNameLen = view.getUint16(localHeaderOffset + 26, true);
        const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
        const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
        const compressed = bytes.subarray(dataStart, dataStart + compressedSize);

        let xmlBytes;
        if (compressionMethod === 0) {
          xmlBytes = compressed;
        } else if (compressionMethod === 8 && typeof DecompressionStream === "function") {
          const ds = new DecompressionStream("deflate-raw");
          const stream = new Blob([compressed]).stream().pipeThrough(ds);
          xmlBytes = new Uint8Array(await new Response(stream).arrayBuffer());
        } else {
          return "";
        }

        const xmlText = decoder.decode(xmlBytes);
        const doc = new DOMParser().parseFromString(xmlText, "application/xml");
        const paragraphs = [...doc.getElementsByTagNameNS("*", "p")];
        const lines = paragraphs
          .map((p) =>
            [...p.getElementsByTagNameNS("*", "t")]
              .map((t) => t.textContent || "")
              .join("")
              .trim()
          )
          .filter(Boolean);
        return lines.join("\n").slice(0, 20000);
      }
      ptr += 46 + nameLen + extraLen + commentLen;
    }
  } catch {
    return "";
  }
  return "";
}

async function extractLegacyDocText(blob) {
  try {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const latin = new TextDecoder("latin1").decode(bytes);
    const matches = latin.match(/[A-Za-zÁÉÍÓÚáéíóúÑñÜü0-9,;:.()\- ]{24,}/g) || [];
    return matches.join("\n").slice(0, 12000);
  } catch {
    return "";
  }
}

function getSessionLabelById(sessionId) {
  if (!sessionId) return "General";
  const found = getSessions().find((s) => String(s.id) === String(sessionId));
  return found ? `[${found.subject}] ${found.date}` : "Sesión guardada";
}

function syncMaterialSessionSelects() {
  const sessions = getSessions();
  const docSel = $("doc-session-select");
  const filterSel = $("doc-filter-session");
  const recSel = $("rec-session-select");
  if (!docSel || !filterSel || !recSel) return;

  const prevDoc = docSel.value;
  const prevFilter = filterSel.value;
  const prevRec = recSel.value;

  const docOpts = [new Option("General (sin sesión específica)", "")];
  const filterOpts = [
    new Option("Todas las sesiones", "__all__"),
    new Option("General (sin sesión específica)", ""),
  ];
  const recOpts = [new Option("Clase actual (resumen en Clase y Estudio)", "current")];

  sessions.forEach((s) => {
    const label = `[${s.subject}] ${s.date}`;
    const val = String(s.id);
    docOpts.push(new Option(label, val, false, val === prevDoc));
    filterOpts.push(new Option(label, val, false, val === prevFilter));
    recOpts.push(new Option(label, val, false, val === prevRec));
  });

  docSel.replaceChildren(...docOpts);
  filterSel.replaceChildren(...filterOpts);
  recSel.replaceChildren(...recOpts);

  if (prevFilter === "") filterSel.value = "";
  else if (!sessions.some((s) => String(s.id) === prevFilter)) filterSel.value = "__all__";
  if (prevRec === "current" || !sessions.some((s) => String(s.id) === prevRec)) {
    recSel.value = "current";
  }
}

function updateSelectedDocInfo() {
  const info = $("doc-selected-info");
  if (!info) return;
  if (!pendingDocFiles.length) {
    info.textContent = "o arrastra archivos .pdf, .docx o .doc aquí";
    return;
  }
  const summary = pendingDocFiles.map((f) => `${f.name} (${formatBytes(f.size)})`).join(", ");
  info.textContent = `${pendingDocFiles.length} archivo(s): ${summary}`;
}

function setPendingDocFiles(fileList) {
  const files = [...(fileList || [])];
  const valid = files.filter(isSupportedSupportDoc);
  const rejected = files.length - valid.length;
  if (rejected > 0) {
    alert("Solo se admiten documentos PDF (.pdf) o Word (.docx, .doc).");
  }
  pendingDocFiles = valid;
  updateSelectedDocInfo();
}

function openOrDownloadDoc(doc, forceDownload = false) {
  const mime =
    doc.type ||
    (doc.ext === "pdf"
      ? "application/pdf"
      : doc.ext === "docx"
        ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        : "application/msword");
  const blob = doc.blob instanceof Blob ? doc.blob : new Blob([doc.blob], { type: mime });
  const url = URL.createObjectURL(blob);

  if (!forceDownload && doc.ext === "pdf") {
    const opened = window.open(url, "_blank", "noopener");
    if (!opened) {
      const a = document.createElement("a");
      a.href = url;
      a.download = doc.name;
      a.click();
    }
  } else {
    const a = document.createElement("a");
    a.href = url;
    a.download = doc.name;
    a.click();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function renderSupportDocs() {
  const listEl = $("docs-list");
  if (!listEl) return;
  const filterVal = $("doc-filter-session")?.value ?? "__all__";
  const filtered = supportDocsCache.filter((d) => {
    if (filterVal === "__all__") return true;
    return (d.sessionId || "") === filterVal;
  });

  if (!filtered.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent =
      filterVal === "__all__"
        ? "Aún no has adjuntado documentos PDF o Word."
        : "No hay documentos adjuntos para esta sesión.";
    listEl.replaceChildren(empty);
    return;
  }

  const cards = filtered.map((doc) => {
    const item = document.createElement("div");
    item.className = "doc-item";

    const meta = document.createElement("div");
    meta.className = "doc-meta";

    const titleRow = document.createElement("div");
    titleRow.className = "doc-title-row";

    const typeBadge = document.createElement("span");
    typeBadge.className = `badge ${doc.ext === "pdf" ? "badge-pdf" : "badge-word"}`;
    typeBadge.textContent = doc.ext === "pdf" ? "PDF" : "WORD";

    const nameEl = document.createElement("span");
    nameEl.className = "doc-name";
    nameEl.textContent = doc.name;

    const sessionBadge = document.createElement("span");
    sessionBadge.className = "badge badge-session";
    sessionBadge.textContent = doc.sessionId ? getSessionLabelById(doc.sessionId) : "General";

    titleRow.append(typeBadge, nameEl, sessionBadge);
    meta.append(titleRow);

    if (doc.note) {
      const noteEl = document.createElement("p");
      noteEl.className = "rec-desc";
      noteEl.textContent = doc.note;
      meta.append(noteEl);
    }

    const detailsEl = document.createElement("p");
    detailsEl.className = "muted";
    const dateStr = doc.createdAt ? new Date(doc.createdAt).toLocaleString() : "";
    detailsEl.textContent = `${formatBytes(doc.size)} · ${dateStr}`;
    meta.append(detailsEl);

    const actions = document.createElement("div");
    actions.className = "row-inline";

    if (doc.ext === "pdf") {
      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "btn primary";
      openBtn.textContent = "Abrir";
      openBtn.addEventListener("click", () => openOrDownloadDoc(doc, false));
      actions.append(openBtn);
    }

    const dlBtn = document.createElement("button");
    dlBtn.type = "button";
    dlBtn.className = doc.ext === "pdf" ? "btn" : "btn primary";
    dlBtn.textContent = "Descargar";
    dlBtn.addEventListener("click", () => openOrDownloadDoc(doc, true));

    const useBtn = document.createElement("button");
    useBtn.type = "button";
    useBtn.className = "btn success";
    useBtn.textContent = "Buscar apoyos";
    useBtn.addEventListener("click", () => {
      if (doc.sessionId && getSessions().some((s) => String(s.id) === doc.sessionId)) {
        $("rec-session-select").value = doc.sessionId;
        $("rec-include-docs").checked = true;
        clearPendingRecFile();
        renderSavedRecommendationsForCurrentTarget();
      } else {
        const mime =
          doc.type ||
          (doc.ext === "pdf"
            ? "application/pdf"
            : "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
        pendingRecFile = new File([doc.blob], doc.name, { type: mime });
        updateRecAttachInfo();
      }
      $("rec-heading")?.scrollIntoView({ behavior: "smooth", block: "start" });
      setStatus(`Listo para buscar apoyos con ${doc.name}`);
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn danger";
    delBtn.textContent = "Borrar";
    delBtn.addEventListener("click", async () => {
      try {
        await deleteSupportDoc(doc.id);
        await refreshSupportDocs();
        setStatus("Documento eliminado");
      } catch (err) {
        alert(err.message || "No se pudo borrar el documento.");
      }
    });

    actions.append(dlBtn, useBtn, delBtn);
    item.append(meta, actions);
    return item;
  });

  listEl.replaceChildren(...cards);
}

async function refreshSupportDocs() {
  try {
    supportDocsCache = await getAllSupportDocs();
  } catch {
    supportDocsCache = [];
  }
  renderSupportDocs();
  renderSessions();
}

// Card 1 events: Upload & Filter
const docFileInput = $("doc-file-input");
const docDropzone = $("doc-dropzone");

docFileInput?.addEventListener("change", (e) => {
  setPendingDocFiles(e.target.files);
});

if (docDropzone) {
  ["dragenter", "dragover"].forEach((ev) => {
    docDropzone.addEventListener(ev, (e) => {
      e.preventDefault();
      docDropzone.classList.add("drag-over");
    });
  });
  ["dragleave", "drop"].forEach((ev) => {
    docDropzone.addEventListener(ev, (e) => {
      e.preventDefault();
      docDropzone.classList.remove("drag-over");
    });
  });
  docDropzone.addEventListener("drop", (e) => {
    if (e.dataTransfer?.files?.length) {
      setPendingDocFiles(e.dataTransfer.files);
    }
  });
}

$("doc-upload-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!pendingDocFiles.length) {
    alert("Primero selecciona al menos un archivo PDF o Word (.pdf, .docx, .doc).");
    return;
  }

  const saveBtn = $("doc-save-btn");
  saveBtn.disabled = true;
  try {
    const sessionId = $("doc-session-select").value || "";
    const sessionLabel = getSessionLabelById(sessionId);
    const note = $("doc-note-input").value.trim();

    setStatus("Guardando documento(s)...");
    for (const file of pendingDocFiles) {
      const ext = getFileExtension(file.name);
      let extractedText = "";
      if (ext === "docx") {
        extractedText = await extractDocxText(file);
      } else if (ext === "doc") {
        extractedText = await extractLegacyDocText(file);
      }
      await saveSupportDoc({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        sessionId,
        sessionLabel,
        name: file.name,
        type: file.type,
        ext,
        size: file.size,
        note,
        blob: file,
        extractedText,
        createdAt: Date.now(),
      });
    }

    pendingDocFiles = [];
    if (docFileInput) docFileInput.value = "";
    $("doc-note-input").value = "";
    updateSelectedDocInfo();
    await refreshSupportDocs();
    setStatus("Documento(s) guardado(s)");
  } catch (err) {
    setStatus("Error");
    alert(err.message || "Error guardando los documentos.");
  } finally {
    saveBtn.disabled = false;
  }
});

$("doc-filter-session")?.addEventListener("change", renderSupportDocs);

// Card 2: Recommendations (Support documents & links for a class/session)
function getStoredSupportRecs() {
  try {
    return JSON.parse(localStorage.getItem(SUPPORT_RECS_KEY) || "{}");
  } catch {
    return {};
  }
}

function saveStoredSupportRecs(map) {
  localStorage.setItem(SUPPORT_RECS_KEY, JSON.stringify(map));
}

function updateRecAttachInfo() {
  const info = $("rec-attach-info");
  const clearBtn = $("rec-attach-clear");
  if (!info || !clearBtn) return;
  if (pendingRecFile) {
    info.textContent = `${pendingRecFile.name} (${formatBytes(pendingRecFile.size)})`;
    clearBtn.classList.remove("hidden");
  } else {
    info.textContent = "Ningún archivo extra adjuntado";
    clearBtn.classList.add("hidden");
  }
}

function clearPendingRecFile() {
  pendingRecFile = null;
  if ($("rec-attach-input")) $("rec-attach-input").value = "";
  updateRecAttachInfo();
}

$("rec-attach-input")?.addEventListener("change", (e) => {
  pendingRecFile = e.target.files?.[0] || null;
  updateRecAttachInfo();
});

$("rec-attach-clear")?.addEventListener("click", clearPendingRecFile);

function extractJsonObjectFromText(raw) {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

function buildSearchUrl(base, paramName, query) {
  const url = new URL(base);
  url.searchParams.set(paramName, query);
  return url.href;
}

function createExternalLink(href, text, className = "rec-link") {
  const a = document.createElement("a");
  a.className = className;
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.textContent = text;
  return a;
}

function renderRecommendations(recData) {
  const box = $("rec-results");
  if (!box) return;

  if (!recData) {
    box.replaceChildren();
    return;
  }

  const sections = [];

  if (recData.resumen_tema || recData.fallbackText) {
    const sec = document.createElement("div");
    sec.className = "rec-section";
    const h3 = document.createElement("h3");
    h3.textContent = recData.sourceLabel
      ? `Tema analizado — ${recData.sourceLabel}`
      : "Tema analizado";
    const p = document.createElement("p");
    p.className = "rec-summary";
    p.textContent = recData.resumen_tema || recData.fallbackText;
    sec.append(h3, p);
    sections.push(sec);
  }

  const groundingLinks = Array.isArray(recData.groundingLinks) ? recData.groundingLinks : [];
  if (groundingLinks.length) {
    const sec = document.createElement("div");
    sec.className = "rec-section";
    const h3 = document.createElement("h3");
    h3.textContent = "Enlaces web verificados de apoyo";
    const ul = document.createElement("ul");
    ul.className = "rec-list";

    groundingLinks.forEach((link) => {
      const safeUrl = sanitizeHttpUrl(link.url);
      if (!safeUrl) return;
      const li = document.createElement("li");
      li.className = "rec-card";
      const a = createExternalLink(safeUrl, link.title || safeUrl);
      const host = document.createElement("span");
      host.className = "rec-url-host";
      host.textContent = new URL(safeUrl).hostname;
      li.append(a, host);
      ul.append(li);
    });

    if (ul.childNodes.length) {
      sec.append(h3, ul);
      sections.push(sec);
    }
  }

  const docs = Array.isArray(recData.documentos_apoyo) ? recData.documentos_apoyo : [];
  if (docs.length) {
    const sec = document.createElement("div");
    sec.className = "rec-section";
    const h3 = document.createElement("h3");
    h3.textContent = "Documentos, lecturas y recursos recomendados";
    const ul = document.createElement("ul");
    ul.className = "rec-list";

    docs.forEach((item) => {
      const title = (item?.titulo || "").trim();
      if (!title) return;
      const li = document.createElement("li");
      li.className = "rec-card";

      const head = document.createElement("div");
      head.className = "rec-card-head";

      const safeUrl = sanitizeHttpUrl(item?.url);
      if (safeUrl) {
        head.append(createExternalLink(safeUrl, title));
      } else {
        const strong = document.createElement("strong");
        strong.textContent = title;
        head.append(strong);
      }

      if (item?.tipo) {
        const badge = document.createElement("span");
        badge.className = "badge badge-type";
        badge.textContent = item.tipo;
        head.append(badge);
      }

      li.append(head);

      if (item?.descripcion) {
        const desc = document.createElement("p");
        desc.className = "rec-desc";
        desc.textContent = item.descripcion;
        li.append(desc);
      }

      if (!safeUrl) {
        const quickLinks = document.createElement("div");
        quickLinks.className = "search-links";
        quickLinks.append(
          createExternalLink(
            buildSearchUrl("https://www.google.com/search", "q", `${title} filetype:pdf`),
            "Buscar PDF",
            "search-chip"
          ),
          createExternalLink(
            buildSearchUrl("https://scholar.google.com/scholar", "q", title),
            "Google Scholar",
            "search-chip"
          )
        );
        li.append(quickLinks);
      }

      ul.append(li);
    });

    if (ul.childNodes.length) {
      sec.append(h3, ul);
      sections.push(sec);
    }
  }

  const queries = Array.isArray(recData.busquedas_sugeridas) ? recData.busquedas_sugeridas : [];
  if (queries.length) {
    const sec = document.createElement("div");
    sec.className = "rec-section";
    const h3 = document.createElement("h3");
    h3.textContent = "Explorar más PDFs, artículos y videos";
    const wrap = document.createElement("div");
    wrap.className = "search-chips";

    queries.forEach((q) => {
      const cleanQ = String(q || "").trim();
      if (!cleanQ) return;
      const row = document.createElement("div");
      row.className = "search-row";

      const label = document.createElement("span");
      label.className = "search-query-label";
      label.textContent = cleanQ;

      const links = document.createElement("div");
      links.className = "search-links";
      links.append(
        createExternalLink(
          buildSearchUrl("https://www.google.com/search", "q", `${cleanQ} filetype:pdf`),
          "PDFs en Google",
          "search-chip"
        ),
        createExternalLink(
          buildSearchUrl("https://scholar.google.com/scholar", "q", cleanQ),
          "Google Scholar",
          "search-chip"
        ),
        createExternalLink(
          buildSearchUrl("https://search.scielo.org/", "q", cleanQ),
          "SciELO",
          "search-chip"
        ),
        createExternalLink(
          buildSearchUrl("https://www.youtube.com/results", "search_query", cleanQ),
          "YouTube",
          "search-chip"
        )
      );

      row.append(label, links);
      wrap.append(row);
    });

    if (wrap.childNodes.length) {
      sec.append(h3, wrap);
      sections.push(sec);
    }
  }

  if (recData.generatedAt) {
    const stamp = document.createElement("p");
    stamp.className = "muted";
    stamp.textContent = `Generado el ${new Date(recData.generatedAt).toLocaleString()}`;
    sections.push(stamp);
  }

  box.replaceChildren(...sections);
}

function renderSavedRecommendationsForCurrentTarget() {
  const targetKey = $("rec-session-select")?.value || "current";
  const stored = getStoredSupportRecs();
  renderRecommendations(stored[targetKey] || null);
}

$("rec-session-select")?.addEventListener("change", renderSavedRecommendationsForCurrentTarget);

$("rec-clear-btn")?.addEventListener("click", () => {
  const targetKey = $("rec-session-select")?.value || "current";
  const stored = getStoredSupportRecs();
  delete stored[targetKey];
  saveStoredSupportRecs(stored);
  renderRecommendations(null);
  setStatus("Resultados limpiados");
});

$("rec-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const genBtn = $("rec-gen-btn");
  genBtn.disabled = true;

  try {
    const targetVal = $("rec-session-select").value || "current";
    const includeAttachedDocs = $("rec-include-docs").checked;
    const focusText = $("rec-focus-input").value.trim();

    let sourceLabel = "Clase actual";
    let subject = "";
    let summaryText = "";
    const extraNotes = [];
    const pdfsToUpload = [];

    if (pendingRecFile) {
      const ext = getFileExtension(pendingRecFile.name);
      sourceLabel = pendingRecFile.name;
      if (ext === "json") {
        const parsed = JSON.parse(await pendingRecFile.text());
        subject = (parsed.subject || "").trim();
        summaryText = (parsed.summary || "").trim();
        if (subject) sourceLabel = `${subject} (${pendingRecFile.name})`;
      } else if (ext === "pdf") {
        pdfsToUpload.push({ blob: pendingRecFile, name: pendingRecFile.name });
      } else if (ext === "docx") {
        const txt = await extractDocxText(pendingRecFile);
        if (txt) extraNotes.push(`Contenido del archivo Word (${pendingRecFile.name}):\n${txt}`);
        else extraNotes.push(`Archivo Word adjunto: ${pendingRecFile.name}`);
      } else if (ext === "doc") {
        const txt = await extractLegacyDocText(pendingRecFile);
        if (txt) extraNotes.push(`Extracto del archivo Word (${pendingRecFile.name}):\n${txt}`);
        else extraNotes.push(`Archivo Word adjunto: ${pendingRecFile.name}`);
      } else {
        const txt = (await pendingRecFile.text()).slice(0, 20000);
        if (txt.trim()) summaryText = txt.trim();
      }
    }

    if (targetVal === "current") {
      if (!pendingRecFile) {
        subject = $("subject-input").value.trim();
        summaryText = $("summary-edit").value.trim();
        sourceLabel = subject ? `Clase actual (${subject})` : "Clase actual";
      }
    } else {
      const sess = getSessions().find((s) => String(s.id) === targetVal);
      if (sess) {
        if (!subject) subject = sess.subject;
        if (!summaryText) summaryText = sess.summary || "";
        if (!pendingRecFile) sourceLabel = `[${sess.subject}] ${sess.date}`;
        else sourceLabel = `${pendingRecFile.name} + [${sess.subject}]`;
      }
    }

    if (includeAttachedDocs && targetVal !== "current") {
      const sessionDocs = supportDocsCache.filter((d) => d.sessionId === targetVal);
      for (const doc of sessionDocs) {
        if (doc.ext === "pdf" && pdfsToUpload.length < 2) {
          pdfsToUpload.push({ blob: doc.blob, name: doc.name });
        } else if (doc.extractedText) {
          extraNotes.push(
            `Documento de apoyo adjunto (${doc.name}${doc.note ? ` - ${doc.note}` : ""}):\n${doc.extractedText.slice(0, 6000)}`
          );
        } else {
          extraNotes.push(`Documento adjunto a la sesión: ${doc.name}${doc.note ? ` (${doc.note})` : ""}`);
        }
      }
    }

    if (!summaryText && !extraNotes.length && !pdfsToUpload.length && !subject) {
      alert(
        "No hay contenido para analizar. Genera o pega un resumen en Clase y Estudio, elige una sesión guardada o adjunta un archivo (.json, .pdf o Word)."
      );
      return;
    }

    getKey();

    const parts = [];
    for (const pdf of pdfsToUpload) {
      setStatus(`Subiendo PDF (${pdf.name}) a Gemini...`);
      const uri = await uploadFileToGemini(pdf.blob, pdf.name, "application/pdf");
      parts.push({ file_data: { mime_type: "application/pdf", file_uri: uri } });
    }

    const contextBlocks = [];
    if (subject) contextBlocks.push(`Materia: ${subject}`);
    if (summaryText) contextBlocks.push(`Resumen / apuntes de la clase:\n${summaryText}`);
    if (extraNotes.length) contextBlocks.push(extraNotes.join("\n\n"));
    if (focusText) contextBlocks.push(`Enfoque solicitado por el estudiante: ${focusText}`);

    const promptText = `Eres un tutor universitario experto. Analiza el contenido de esta clase y recomienda documentos, lecturas, guías, artículos académicos, videos y enlaces de apoyo en español (o inglés si es material de referencia clave) que ayuden al estudiante a profundizar y reforzar exactamente los temas vistos.

Reglas estrictas:
- Responde ÚNICAMENTE con un objeto JSON válido con esta estructura exacta:
{
  "resumen_tema": "Síntesis en 2-3 frases de los temas clave detectados en la clase.",
  "documentos_apoyo": [
    {
      "titulo": "Título claro del documento, guía, artículo, libro o video",
      "tipo": "PDF | Artículo | Libro | Video | Guía | Curso",
      "descripcion": "Explicación breve de cómo apoya o amplía la clase",
      "url": "https://... (incluye solo URLs reales verificadas; si no tienes una URL verificada exacta, deja una cadena vacía \"\")"
    }
  ],
  "busquedas_sugeridas": [
    "3 a 5 consultas específicas para buscar documentos PDF, artículos o tutoriales del tema"
  ]
}
- Incluye entre 5 y 7 elementos útiles y variados en "documentos_apoyo".
- No inventes URLs falsas; si no estás seguro de la URL exacta, deja "url": "".

Contenido de la clase:
${contextBlocks.join("\n\n")}`;

    parts.push({ text: promptText });

    setStatus("Buscando documentos y enlaces de apoyo...");
    let rawText = "";
    let groundingLinks = [];

    try {
      const searchResult = await callGeminiWithSearch(parts);
      rawText = searchResult.text;
      groundingLinks = searchResult.groundingLinks;
    } catch (searchErr) {
      if (searchErr?.message === "Falta API Key") throw searchErr;
      // Fallback without Google Search tool if unsupported on the current key/model
      rawText = await callGemini(parts, true);
      groundingLinks = [];
    }

    const parsed = extractJsonObjectFromText(rawText);
    const resultPayload = {
      sourceLabel,
      generatedAt: Date.now(),
      groundingLinks,
      resumen_tema: parsed?.resumen_tema || "",
      documentos_apoyo: Array.isArray(parsed?.documentos_apoyo) ? parsed.documentos_apoyo : [],
      busquedas_sugeridas: Array.isArray(parsed?.busquedas_sugeridas)
        ? parsed.busquedas_sugeridas
        : subject
          ? [subject]
          : [],
      fallbackText: parsed ? "" : rawText,
    };

    const stored = getStoredSupportRecs();
    stored[targetVal] = resultPayload;
    saveStoredSupportRecs(stored);
    renderRecommendations(resultPayload);
    setStatus("Material de apoyo listo");
  } catch (err) {
    setStatus("Error");
    if (err?.message !== "Falta API Key") {
      alert(err.message || "Error buscando documentos y enlaces de apoyo.");
    }
  } finally {
    genBtn.disabled = false;
  }
});

// Initialize Material de Apoyo
syncMaterialSessionSelects();
refreshSupportDocs();
renderSavedRecommendationsForCurrentTarget();


