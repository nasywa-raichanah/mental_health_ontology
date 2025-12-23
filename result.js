/* ===============================
   UTIL
================================ */
const showLoading = () => document.getElementById("loading").style.display="flex";
const hideLoading = () => document.getElementById("loading").style.display="none";

showLoading();

/* ===============================
   LOAD RESULT
================================ */
const data = JSON.parse(localStorage.getItem("mindcheck_result"));

const localName = i => i.substring(Math.max(i.lastIndexOf("/"), i.lastIndexOf("#")) + 1);
const humanize = x => {
  let s = x.replace(/^c_|^s_|^t_|^a_/, "");
  if (s === s.toUpperCase()) return s;
  return s.replace(/([a-z])([A-Z])/g, "$1 $2").trim();
};

/* ===============================
   LOAD ONTOLOGY
================================ */
fetch("MH.ttl")
.then(r => r.text())
.then(ttl => {
  const parser = new N3.Parser();
  const quads = parser.parse(ttl);

  const symptomLabel = {};
  const therapyLabel = {};
  const activityLabel = {};
  const disorderLabel = {};

  quads.forEach(q => {
    const s = localName(q.subject.value);
    const p = localName(q.predicate.value);
    const o = localName(q.object.value);

    if (s.startsWith("s_") && p === "comment") {
      symptomLabel[s] = q.object.value;
    }

    if (s.startsWith("t_") && p === "type" && o !== "NamedIndividual" && o !== "Therapy") {
      therapyLabel[s] = humanize(o);
    }

    if (s.startsWith("a_") && p === "type" && o === "Activity") {
      activityLabel[s] = humanize(s);
    }

    if (s.startsWith("c_")) {
      disorderLabel[s] = humanize(s);
    }
  });

  render(symptomLabel, disorderLabel, therapyLabel, activityLabel);
  hideLoading();
})
.catch(err => {
  hideLoading();
  document.getElementById("resultBox").innerHTML =
    `<b>Terjadi error saat memuat ontologi.</b><div class="note">${String(err)}</div>`;
});

/* ===============================
   RENDER
================================ */
function render(symptomLabel, disorderLabel, therapyLabel, activityLabel){
  let html = "";

  if (!data || !data.results || data.results.length === 0) {
    html = `
      <b>Yeay! Kamu baik-baik saja 💛</b><br><br>
      Sepertinya tidak ada pola yang mengarah pada kondisi tertentu hari ini.
      Terima kasih sudah mengecek dirimu 🌿
      <div class="note">
        Tetap jaga kesehatan mental dan jangan ragu mencari bantuan jika diperlukan 💛
      </div>
    `;
    document.getElementById("resultBox").innerHTML = html;
    return;
  }

  data.results.forEach((r, idx) => {
    const dName = disorderLabel[r.disorder] || humanize(r.disorder);

    const matchedList = (r.matchedSymptoms || [])
      .map(s => `<li>${symptomLabel[s] || humanize(s)}</li>`)
      .join("");

    const suggestions = Array.from(new Set([...(r.therapies || []), ...(r.activities || [])]));

    const suggestionList = suggestions
      .map(x => {
        if (x.startsWith("t_")) return `<li>${therapyLabel[x] || humanize(x)}</li>`;
        if (x.startsWith("a_")) return `<li>${activityLabel[x] || humanize(x)}</li>`;
        return `<li>${humanize(x)}</li>`;
      })
      .join("");

    html += `
      <div style="margin-bottom:18px;">
        <b>Kondisi yang mungkin kamu alami${data.results.length>1 ? ` (#${idx+1})` : ""}:</b><br>
        <span style="font-size:18px;color:#6A92A6;"><b>${dName}</b></span><br>

        <br>
        <b>Gejala yang cocok:</b>
        <ul>${matchedList || "<li>-</li>"}</ul>

        <b>Saran penanganan awal:</b>
        <ul>${suggestionList || "<li>-</li>"}</ul>
      </div>
    `;
  });

  html += `
    <div class="note">
      ⚠️ Hasil ini <b>bukan diagnosis medis</b>. Untuk penanganan lebih lanjut,
      silakan konsultasi dengan profesional kesehatan mental.
    </div>
  `;

  document.getElementById("resultBox").innerHTML = html;
}