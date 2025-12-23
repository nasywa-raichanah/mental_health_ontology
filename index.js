/* ===============================
   CATEGORY MAP (UI ONLY)
================================ */
const CATEGORY_MAP = {
  DepressiveSymptom: "Perasaan & Mood",
  BPDSymptoms: "Perasaan & Mood",
  AnxietySymptoms: "Kecemasan & Pikiran",
  PanicDisorderSymptoms: "Kecemasan & Pikiran",
  EatingDisorderSymptoms: "Makan & Tubuh",
  ARFIDSymptom: "Makan & Tubuh",
  AnorexiaNervosaSymptom: "Makan & Tubuh",
  BingeEatingSymptom: "Makan & Tubuh",
  BulimiaNervosaSymptom: "Makan & Tubuh",
  PicaSymptom: "Makan & Tubuh",
  RuminationSyndromSymptom: "Makan & Tubuh",
  ADHDSymptoms: "Fokus & Perilaku",
  BehavioralDyscontrolSymptoms: "Fokus & Perilaku",
  TraumaSymptoms: "Ketakutan Masa Lalu",
  OCDSymptoms: "Ketakutan Masa Lalu",
  ManicSymptom: "Tidur & Energi",
};

/* ===============================
   GLOBAL STORE
================================ */
let symptoms = {};               // symptom individual -> {label, category, directClass}
let classParent = {};            // class -> parent class
let disorderSymptoms = {};       // c_* -> [s_*]
let disorderTherapies = {};      // c_* -> [t_*]
let minRules = {};               // c_* -> int

let personWithRules = {};        // PersonWithX -> {symptomMin, symptomClass, duration:{minExclusive?, maxExclusive?}}
let swrlMap = {};                // PersonWithX -> {condition, therapies:[], activities:[]}

/* ===============================
   UTIL
================================ */
function prettifyClassName(name){
  return name
    .replace(/Symptoms?$/,"")
    .replace(/([a-z])([A-Z])/g,"$1 $2")
    .trim();
}
const localName = iri =>
  iri.substring(Math.max(iri.lastIndexOf("/"), iri.lastIndexOf("#")) + 1);

const isBlank = v => typeof v === "string" && v.startsWith("_:");

function addIndex(spo, s, p, o){
  if(!spo[s]) spo[s] = {};
  if(!spo[s][p]) spo[s][p] = [];
  spo[s][p].push(o);
}

function getIndex(spo, s, p){
  return (spo[s] && spo[s][p]) ? spo[s][p] : [];
}

/* RDF list traversal */
function readList(spo, head){
  const out = [];
  let cur = head;
  while(cur && cur !== "http://www.w3.org/1999/02/22-rdf-syntax-ns#nil"){
    const first = getIndex(spo, cur, "http://www.w3.org/1999/02/22-rdf-syntax-ns#first")[0];
    const rest  = getIndex(spo, cur, "http://www.w3.org/1999/02/22-rdf-syntax-ns#rest")[0];
    if(first) out.push(first);
    cur = rest;
  }
  return out;
}

function isSubclassOf(cls, target){
  // walk up via rdfs:subClassOf chain (class IRIs only)
  let cur = cls;
  const seen = new Set();
  while(cur && !seen.has(cur)){
    seen.add(cur);
    if(cur === target) return true;
    cur = classParent[localName(cur)];
  }
  return false;
}

/* ===============================
   LOAD ONTOLOGY
================================ */
fetch("MH.ttl")
.then(r=>r.text())
.then(ttl=>{
  const parser = new N3.Parser();
  const quads = parser.parse(ttl);

  const spo = {};
  const symptomDirectClass = {};
  const symptomLabel = {};

  // pass 1: index all triples + gather simple maps
  quads.forEach(q=>{
    const sVal = q.subject.value;
    const pVal = q.predicate.value;
    const oVal = q.object.value;

    addIndex(spo, sVal, pVal, oVal);

    const s = localName(sVal);
    const p = localName(pVal);

    // class hierarchy (ignore blank nodes as parent targets)
    if(p === "subClassOf" && !isBlank(oVal)){
      classParent[s] = oVal;
    }

    // symptom individual -> direct type (non Symptom/NamedIndividual)
    if(s.startsWith("s_") && p === "type"){
      const o = localName(oVal);
      if(o !== "Symptom" && o !== "NamedIndividual"){
        symptomDirectClass[s] = oVal; // store full IRI
      }
    }

    // symptom label
    if(s.startsWith("s_") && p === "comment"){
      symptomLabel[s] = q.object.value;
    }

    // disorder -> symptoms
    if(p === "hasSymptomDisorder"){
      if(!disorderSymptoms[s]) disorderSymptoms[s] = [];
      disorderSymptoms[s].push(localName(oVal));
    }

    // disorder -> therapies
    if(p === "treatedBy"){
      if(!disorderTherapies[s]) disorderTherapies[s] = [];
      disorderTherapies[s].push(localName(oVal));
    }

    // min required symptoms (for disorders that still use this property)
    if(p === "minRequiredSymptoms"){
      minRules[s] = Number(q.object.value);
    }
  });

  // pass 2: build symptom UI data (category from class ancestry + dynamic fallback)
  for(const s in symptomDirectClass){
  let clsIri = symptomDirectClass[s];
  let cat = null;

  let cur = localName(clsIri);
  let lastSymptomClass = null;

  while(cur){
      if(CATEGORY_MAP[cur]){
      cat = CATEGORY_MAP[cur];
      break;
      }
      lastSymptomClass = cur;
      const parentIri = classParent[cur];
      cur = parentIri ? localName(parentIri) : null;
  }

  // fallback dinamis: pakai nama class ontology
  if(!cat && lastSymptomClass){
      cat = prettifyClassName(lastSymptomClass);
  }

  symptoms[s] = {
      label: symptomLabel[s] || s,
      category: cat || "Lainnya",
      directClassIri: clsIri
  };
  }

  // pass 3: extract PersonWith* equivalent-class rules (OWL restrictions)
  // Strategy:
  //   PersonWithX owl:equivalentClass _:b .
  //   _:b owl:intersectionOf ( ... _:rSym _:rDur ... )
  //   _:rSym a owl:Restriction ; owl:onProperty :hasSymptomPerson ;
  //         owl:minQualifiedCardinality "N"^^xsd:nonNegativeInteger ; owl:onClass :SomeSymptomClass .
  //   _:rDur a owl:Restriction ; owl:onProperty :hasDuration ; owl:someValuesFrom [ a rdfs:Datatype ; owl:withRestrictions ( [ xsd:minExclusive "730"^^xsd:integer ] ... ) ] .
  const OWL_EQ  = "http://www.w3.org/2002/07/owl#equivalentClass";
  const OWL_INT = "http://www.w3.org/2002/07/owl#intersectionOf";
  const OWL_REST= "http://www.w3.org/2002/07/owl#Restriction";
  const RDF_TYPE= "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
  const OWL_ONP = "http://www.w3.org/2002/07/owl#onProperty";
  const OWL_MINQ= "http://www.w3.org/2002/07/owl#minQualifiedCardinality";
  const OWL_ONC = "http://www.w3.org/2002/07/owl#onClass";
  const OWL_SOME= "http://www.w3.org/2002/07/owl#someValuesFrom";
  const OWL_WITH= "http://www.w3.org/2002/07/owl#withRestrictions";

  const HAS_SYMPTOM_PERSON = "hasSymptomPerson";
  const HAS_DURATION = "hasDuration";

  // find all classes that look like PersonWith*
  Object.keys(spo).forEach(sIri=>{
    const sLocal = localName(sIri);
    if(!sLocal.startsWith("PersonWith")) return;

    const eqNodes = getIndex(spo, sIri, OWL_EQ);
    if(!eqNodes.length) return;

    // take the first equivalentClass that has intersectionOf
    for(const eq of eqNodes){
      const intHead = getIndex(spo, eq, OWL_INT)[0];
      if(!intHead) continue;

      const items = readList(spo, intHead);
      const rule = { symptomMin: null, symptomClass: null, duration: {} };

      items.forEach(item=>{
        // identify Restriction nodes
        const types = getIndex(spo, item, RDF_TYPE).map(localName);
        if(!types.includes("Restriction")) return;

        const propIri = getIndex(spo, item, OWL_ONP)[0];
        const propLocal = propIri ? localName(propIri) : null;

        if(propLocal === HAS_SYMPTOM_PERSON){
          const minQ = getIndex(spo, item, OWL_MINQ)[0];
          const onC  = getIndex(spo, item, OWL_ONC)[0];
          if(minQ && onC){
            rule.symptomMin = Number(minQ);
            rule.symptomClass = localName(onC);
          }
        }

        if(propLocal === HAS_DURATION){
          const some = getIndex(spo, item, OWL_SOME)[0];
          if(!some) return;
          const withHead = getIndex(spo, some, OWL_WITH)[0];
          if(!withHead) return;

          const facetNodes = readList(spo, withHead);
          facetNodes.forEach(fn=>{
            // facet node will have xsd:minExclusive / xsd:maxExclusive etc
            const preds = spo[fn] ? Object.keys(spo[fn]) : [];
            preds.forEach(pred=>{
              const predLocal = localName(pred);
              if(predLocal === "minExclusive" || predLocal === "minInclusive" ||
                 predLocal === "maxExclusive" || predLocal === "maxInclusive"){
                const v = Number(getIndex(spo, fn, pred)[0]);
                rule.duration[predLocal] = v;
              }
            });
          });
        }
      });

      if(rule.symptomMin && rule.symptomClass){
        personWithRules[sLocal] = rule;
      }
      break;
    }
  });

  // pass 4: extract SWRL rules mapping PersonWith* -> condition/therapy/activity
  // We only need ClassAtom(PersonWithX p) in body and property atoms in head.
  const SWRL_NS = "http://www.w3.org/2003/11/swrl#";
  const SWRL_IMP = SWRL_NS + "Imp";
  const SWRL_BODY = SWRL_NS + "body";
  const SWRL_HEAD = SWRL_NS + "head";
  const SWRL_CLASS_ATOM = SWRL_NS + "ClassAtom";
  const SWRL_IPROP_ATOM = SWRL_NS + "IndividualPropertyAtom";
  const SWRL_CLASS_PRED = SWRL_NS + "classPredicate";
  const SWRL_PROP_PRED  = SWRL_NS + "propertyPredicate";
  const SWRL_ARG2       = SWRL_NS + "argument2";

  Object.keys(spo).forEach(ruleNode=>{
    const types = getIndex(spo, ruleNode, RDF_TYPE);
    if(!types.includes(SWRL_IMP)) return;

    const bodyHead = getIndex(spo, ruleNode, SWRL_BODY)[0];
    const headHead = getIndex(spo, ruleNode, SWRL_HEAD)[0];
    if(!bodyHead || !headHead) return;

    const bodyAtoms = readList(spo, bodyHead);
    const headAtoms = readList(spo, headHead);

    let pw = null;

    bodyAtoms.forEach(a=>{
      const aTypes = getIndex(spo, a, RDF_TYPE);
      if(!aTypes.includes(SWRL_CLASS_ATOM)) return;

      const clsPred = getIndex(spo, a, SWRL_CLASS_PRED)[0];
      if(clsPred){
        const name = localName(clsPred);
        if(name.startsWith("PersonWith")) pw = name;
      }
    });

    if(!pw) return;

    if(!swrlMap[pw]) swrlMap[pw] = { condition: null, therapies: [], activities: [] };

    headAtoms.forEach(a=>{
      const aTypes = getIndex(spo, a, RDF_TYPE);
      if(!aTypes.includes(SWRL_IPROP_ATOM)) return;

      const propPred = getIndex(spo, a, SWRL_PROP_PRED)[0];
      const arg2 = getIndex(spo, a, SWRL_ARG2)[0];
      if(!propPred || !arg2) return;

      const propName = localName(propPred);
      const objName = localName(arg2);

      if(propName === "hasCondition"){
        swrlMap[pw].condition = objName;
      }else if(propName === "suggestedTherapy"){
        swrlMap[pw].therapies.push(objName);
      }else if(propName === "recommendedActivity"){
        swrlMap[pw].activities.push(objName);
      }
    });
  });

  buildUI();
})
.catch(err=>{
  const container=document.getElementById("symptomContainer");
  container.innerHTML = `<div style="padding:12px;background:#fff3cd;border-radius:12px;color:#8a6d3b;">
    Gagal memuat ontology-md.ttl. Pastikan file berada di folder yang sama.
    <div style="margin-top:8px;font-size:12px;">${String(err)}</div>
  </div>`;
});

/* ===============================
   BUILD UI
================================ */
function buildUI(){
  const grouped = {};
  Object.keys(symptoms).forEach(s=>{
    const c = symptoms[s].category;
    if(!grouped[c]) grouped[c]=[];
    grouped[c].push(s);
  });

  const container=document.getElementById("symptomContainer");
  container.innerHTML="";

  Object.keys(grouped).forEach(cat=>{
    const id=cat.replace(/\s+/g,"_");
    let html=`
      <div class="group">
        <div class="group-header" onclick="toggle('${id}')">
          <span>${cat}</span><span id="icon_${id}">+</span>
        </div>
        <div class="group-body" id="body_${id}">
    `;
    grouped[cat].forEach(s=>{
      html+=`<label><input type="checkbox" value="${s}"> ${symptoms[s].label}</label>`;
    });
    html+=`</div></div>`;
    container.innerHTML+=html;
  });
}

function toggle(id){
  const body=document.getElementById("body_"+id);
  const icon=document.getElementById("icon_"+id);
  body.style.display=body.style.display==="block"?"none":"block";
  icon.textContent=icon.textContent==="+"?"–":"+";
}

/* ===============================
   DIAGNOSIS (ONTOLOGY-DRIVEN)
   - Uses:
     (A) PersonWith* OWL restrictions + SWRL mapping (when available)
     (B) Legacy: c_* hasSymptomDisorder + minRequiredSymptoms (when available)
================================ */
function runDiagnosis(){
  const selected=[...document.querySelectorAll("input:checked")].map(x=>x.value);
  const durationRaw = document.getElementById("durationInput")?.value;
  const duration = Number(durationRaw || 0);

  const results = [];
  const byDisorder = {};

  function upsert(res){
    const key = res.disorder;
    if(!byDisorder[key]){
      byDisorder[key] = res;
      results.push(res);
      return;
    }
    // merge (keep higher score; union lists)
    const cur = byDisorder[key];
    cur.matchedSymptoms = Array.from(new Set([...(cur.matchedSymptoms||[]), ...(res.matchedSymptoms||[])]));
    cur.therapies = Array.from(new Set([...(cur.therapies||[]), ...(res.therapies||[])]));
    cur.activities = Array.from(new Set([...(cur.activities||[]), ...(res.activities||[])]));
    cur.matched = Math.max(cur.matched||0, res.matched||0);
    cur.total = Math.max(cur.total||0, res.total||0);
    cur.score = Math.max(cur.score||0, res.score||0);
  }

  // (A) PersonWith* rules
  Object.keys(personWithRules).forEach(pw=>{
    const rule = personWithRules[pw];
    // match selected symptoms that fall under the required symptom class
    const requiredClass = rule.symptomClass;

    const matchedSymptoms = selected.filter(s=>{
      const direct = symptoms[s]?.directClassIri;
      if(!direct) return false;
      // check if directClass is subclass of requiredClass
      // requiredClass is local name; convert to full IRI by finding any classParent chain match by local name
      // We can compare by local name during traversal:
      let cur = localName(direct);
      while(cur){
        if(cur === requiredClass) return true;
        const parentIri = classParent[cur];
        cur = parentIri ? localName(parentIri) : null;
      }
      return false;
    });

    if(matchedSymptoms.length < rule.symptomMin) return;

    // duration constraints
    const d = rule.duration || {};
    if(d.minExclusive !== undefined && !(duration > d.minExclusive)) return;
    if(d.minInclusive !== undefined && !(duration >= d.minInclusive)) return;
    if(d.maxExclusive !== undefined && !(duration < d.maxExclusive)) return;
    if(d.maxInclusive !== undefined && !(duration <= d.maxInclusive)) return;

    const map = swrlMap[pw] || {};
    const disorder = map.condition || ("c_" + pw.replace(/^PersonWith/, ""));

    // score relative to required minimum (cap at 100)
    const score = Math.min(100, Math.round((matchedSymptoms.length / rule.symptomMin) * 100));

    upsert({
      disorder,
      matched: matchedSymptoms.length,
      total: rule.symptomMin,
      score,
      matchedSymptoms,
      therapies: map.therapies || [],
      activities: map.activities || []
    });
  });

  // (B) Legacy disorder individuals with explicit symptom lists + min rules
  for(const d in disorderSymptoms){
    const matched = disorderSymptoms[d].filter(s=>selected.includes(s));
    const min = minRules[d];
    if(min !== undefined && matched.length >= min){
      const score = Math.round((matched.length / Math.max(1, disorderSymptoms[d].length)) * 100);
      upsert({
        disorder: d,
        matched: matched.length,
        total: disorderSymptoms[d].length,
        score,
        matchedSymptoms: matched,
        therapies: disorderTherapies[d] || [],
        activities: []
      });
    }
  }

  results.sort((a,b)=>b.score-a.score);

  localStorage.setItem("mindcheck_result",JSON.stringify({
    selectedSymptoms: selected,
    duration,
    results
  }));

  window.location.href="result.html";
}
