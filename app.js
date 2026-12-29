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

async function uploadAudioToGemini(blob) {
  const key = getKey();
  const startRes = await fetch(
    `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${key}`,
    {
      method: "POST",
      headers: {
        "X-Goog-Upload-Protocol": "resumable",
        "X-Goog-Upload-Command": "start",
        "X-Goog-Upload-Header-Content-Length": blob.size,
        "X-Goog-Upload-Header-Content-Type": blob.type || "audio/webm",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ file: { display_name: "clase_audio" } }),
    }
  );
  const uploadUrl = startRes.headers.get("X-Goog-Upload-URL");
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
  return fileInfo.file.uri;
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

function renderSessions() {
  const list = getSessions();
  const filter = $("subject-filter").value;
  const subjects = [...new Set(list.map((s) => s.subject))];
  $("subject-filter").innerHTML = `<option value="">Todas las materias</option>` + subjects.map((s) => `<option ${s === filter ? "selected" : ""}>${s}</option>`).join("");
  const box = $("sessions-list");
  box.innerHTML = "";
  list.filter((s) => !filter || s.subject === filter).forEach((s) => {
    const row = document.createElement("div");
    row.className = "session-item";
    row.innerHTML = `<label><input type="checkbox" class="comb-chk" value="${s.id}" style="width:auto"> [${s.subject}] ${s.date}</label>
      <div class="row-inline">
        <button class="btn primary open-s">Abrir</button>
        <button class="btn exp-s">Exportar</button>
        <button class="btn del-s">Borrar</button>
      </div>`;
    row.querySelector(".open-s").onclick = () => {
      $("subject-input").value = s.subject;
      $("summary-edit").value = s.summary;
      renderQuiz(s.quiz || []);
      document.querySelector('[data-tab="study"]').click();
    };
    row.querySelector(".exp-s").onclick = () => {
      const payload = { created_at: s.date, subject: s.subject, summary: s.summary, quiz: s.quiz || [] };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      const subj = (s.subject || "general").replace(/[^a-zA-Z0-9_-]/g, "_");
      a.download = `${subj}_sesion_${s.id}.json`;
      a.click();
    };
    row.querySelector(".del-s").onclick = () => saveSessions(getSessions().filter((x) => x.id !== s.id));
    box.appendChild(row);
  });
}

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

