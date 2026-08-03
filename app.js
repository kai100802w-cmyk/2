/* 記憶図書館 — 全機能。ビルド不要、依存なし。
   データは端末内(localStorage)のみ。外部送信はAIキーを設定した場合の整理リクエストだけ。 */

/* ========== 定数 ========== */
const DAY = 86400000;
const INTERVALS = [1, 2, 4, 7, 15, 30, 60, 120, 240];   // 忘却曲線にもとづく復習間隔(日)
const MASTER_STAGE = 5;                                  // 30日間隔に達したら習得済み
const TITLES = [
  { lv: 1, n: "見習い", need: 0 }, { lv: 2, n: "閲覧者", need: 50 },
  { lv: 3, n: "書架係", need: 120 }, { lv: 4, n: "司書補", need: 250 },
  { lv: 5, n: "司書", need: 450 }, { lv: 6, n: "主任司書", need: 700 },
  { lv: 7, n: "蔵書家", need: 1100 }, { lv: 8, n: "書誌学者", need: 1600 },
  { lv: 9, n: "館長", need: 2300 }, { lv: 10, n: "大賢者", need: 3200 },
];
const COLORS = ["#C9A227", "#B0463A", "#5E9080", "#6B7FA8", "#A8749A", "#C97F3A", "#7E9B54"];
const TONES = {
  bell: { label: "鐘", seq: [[880, 0], [1174, .16], [1568, .32]], type: "sine", dur: 1.5 },
  soft: { label: "やわらか", seq: [[523, 0], [659, .22]], type: "triangle", dur: 1.1 },
  clear: { label: "はっきり", seq: [[1046, 0], [1046, .18], [1318, .36]], type: "square", dur: .5 },
};
const KINDS = ["定義", "疑問", "気づき", "手順"];

const DEFAULTS = {
  notes: [], log: {},
  settings: { notifyOn: true, notifyTime: "20:00", alarmOn: true, alarmTone: "bell",
              dailyCap: 20, surpriseEvery: 14, apiKey: "", model: "", proxy: "" },
};

/* ========== 保存 ========== */
const KEY = "kioku:data";
const clone = (o) => JSON.parse(JSON.stringify(o));
let DB = (() => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "null");
    if (!v) return clone(DEFAULTS);
    return { ...DEFAULTS, ...v, settings: { ...DEFAULTS.settings, ...(v.settings || {}) } };
  } catch (_) { return clone(DEFAULTS); }
})();
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(KEY, JSON.stringify(DB)); }
    catch (_) { toast("保存できませんでした。空き容量を確認してください。"); }
  }, 300);
}

/* ========== 小道具 ========== */
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const todayKey = () => new Date().toISOString().slice(0, 10);
function hue(s) { let h = 0; for (let i = 0; i < (s || "").length; i++) h = (h * 31 + s.charCodeAt(i)) % 9973; return COLORS[h % COLORS.length]; }
function fmtDate(t) {
  if (!t) return "—";
  const d = Math.round((new Date(new Date(t).toDateString()) - new Date(new Date().toDateString())) / DAY);
  return d === 0 ? "今日" : d === 1 ? "明日" : d < 0 ? `${-d}日超過` : `${d}日後`;
}
const interval = (st) => INTERVALS[Math.min(Math.max(st, 0), INTERVALS.length - 1)];
const xpOf = () => DB.notes.reduce((s, n) => s + (n.mastered ? 12 : 3) + n.reps * 2, 0);
function rankOf(xp) {
  let cur = TITLES[0], next = TITLES[1];
  TITLES.forEach((t, i) => { if (xp >= t.need) { cur = t; next = TITLES[i + 1] || null; } });
  return { cur, next, pct: next ? Math.min(100, (xp - cur.need) / (next.need - cur.need) * 100) : 100 };
}
const dueList = () => DB.notes.filter((n) => !n.mastered && n.next <= Date.now()).sort((a, b) => a.next - b.next);
const surpriseList = () => DB.notes.filter((n) => n.mastered && (n.surpriseAt || 0) <= Date.now());
const cats = () => [...new Set(DB.notes.map((n) => n.category).filter(Boolean))].sort();

function toast(msg) {
  document.querySelector(".toast")?.remove();
  const d = document.createElement("div");
  d.className = "toast"; d.textContent = msg;
  document.body.appendChild(d);
  setTimeout(() => d.remove(), 2400);
}

/* ========== 音 ========== */
let actx = null;
function playAlarm(tone) {
  try {
    const T = TONES[tone] || TONES.bell;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    actx = actx || new AC();
    if (actx.state === "suspended") actx.resume();
    const t0 = actx.currentTime;
    for (const [f, off] of T.seq) {
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = T.type; o.frequency.value = f;
      g.gain.setValueAtTime(0, t0 + off);
      g.gain.linearRampToValueAtTime(.22, t0 + off + .015);
      g.gain.exponentialRampToValueAtTime(.0001, t0 + off + T.dur);
      o.connect(g).connect(actx.destination);
      o.start(t0 + off); o.stop(t0 + off + T.dur + .05);
    }
    return true;
  } catch (_) { return false; }
}

/* ========== 通知 ========== */
if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
async function notifyOS(title, body, silent) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    const reg = await navigator.serviceWorker?.ready;
    if (reg?.active) reg.active.postMessage({ type: "notify", title, body, silent });
    else new Notification(title, { body, silent });
  } catch (_) {}
}
const fired = new Set();
setInterval(() => {
  const s = DB.settings;
  if (!s.notifyOn) return;
  const d = new Date();
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (hm !== s.notifyTime || fired.has(todayKey())) return;
  const c = dueList().length + surpriseList().length;
  if (!c) return;
  fired.add(todayKey());
  toast(`復習の時間です — ${c}枚`);
  if (s.alarmOn) playAlarm(s.alarmTone);
  notifyOS("記憶図書館", `復習を待つカードが${c}枚あります`, s.alarmOn);
}, 20000);
setInterval(() => { if (view === "shelf") render(); }, 60000);

/* ========== メモをカードに整理する ========== */
const CAT_WORDS = {
  数学: ["微分", "積分", "関数", "方程式", "定理", "証明", "確率", "行列", "ベクトル", "三角", "対数", "数列", "公式", "図形"],
  英語: ["英単語", "英文", "熟語", "文法", "過去形", "現在完了", "不定詞", "動名詞", "関係代名詞", "発音"],
  国語: ["古文", "漢文", "助動詞", "係り結び", "敬語", "俳句", "短歌", "評論"],
  物理: ["力学", "運動", "電流", "電圧", "波", "エネルギー", "加速度", "magnetic", "重力", "抵抗"],
  化学: ["мол", "モル", "化合", "酸化", "還元", "元素", "分子", "イオン", "有機", "触媒", "溶液"],
  生物: ["細胞", "遺伝", "酵素", "DNA", "光合成", "免疫", "神経", "進化", "ホルモン"],
  歴史: ["時代", "幕府", "条約", "革命", "戦争", "王朝", "改革", "世紀", "天皇", "将軍"],
  地理: ["気候", "地形", "人口", "産業", "平野", "山脈", "貿易"],
  プログラミング: ["関数", "変数", "配列", "クラス", "API", "コード", "Python", "JavaScript", "SQL", "型", "ループ", "非同期"],
  医学: ["症状", "疾患", "診断", "投与", "神経", "血管", "筋肉", "骨"],
  資格: ["試験", "過去問", "出題", "法令", "条文"],
};
function guessCategory(text) {
  let best = "未分類", score = 0;
  for (const [cat, words] of Object.entries(CAT_WORDS)) {
    const s = words.reduce((a, w) => a + (text.includes(w) ? 1 : 0), 0);
    if (s > score) { score = s; best = cat; }
  }
  // 既存カテゴリ名がそのまま書かれていれば優先
  for (const c of cats()) if (text.includes(c)) return c;
  return best;
}
function guessKind(l) {
  if (/^(疑問|質問)|[?？]\s*$/.test(l)) return "疑問";
  if (/^(気づき|発見|→|💡)/.test(l)) return "気づき";
  if (/^\d+[.)]|^(手順|ステップ)/.test(l)) return "手順";
  return "定義";
}
const MARKERS = ["疑問", "質問", "気づき", "発見", "手順", "ステップ", "メモ", "問", "答"];
function organizeLocal(text) {
  const blocks = String(text).split(/\n\s*\n|\n(?=[^\s])/).map((b) => b.trim()).filter(Boolean);
  return blocks.slice(0, 12).map((b) => {
    const body = b.replace(/^[・\-*●○◇#>\s]+/, "").replace(/\s+/g, " ");
    const m = body.match(/^(.{1,20}?)\s*[:：=＝]\s*(.+)$/);
    let title, summary;
    if (m && !MARKERS.includes(m[1].trim())) { title = m[1].trim(); summary = m[2].trim(); }
    else { summary = (m ? m[2] : body).trim(); title = summary.slice(0, 15); }
    const tags = [...new Set(
      body.split(/[\s、。,.()（）「」:：=＝\/×→]+/)
        .map((w) => w.replace(/[はがのをにでとも]$/, ""))
        .filter((w) => w.length >= 2 && w.length <= 10 && !/^\d+$/.test(w) && !MARKERS.includes(w))
    )].slice(0, 5);
    return { title: title.slice(0, 15), summary, category: guessCategory(body), tags, kind: guessKind(body) };
  });
}

const PROMPT = `あなたは学習内容を整理する司書です。学習メモを読み、独立した知識カードに分割してください。
規則:
- 1カード=1つの覚えるべき知識。話題が複数あれば分割(最大8枚)。
- title: 15字以内の見出し
- summary: 要点を80〜160字。断片的な原文も文として補完する
- category: 「数学」「英語」「歴史」など日本語の分野名。既存カテゴリに合うものがあれば必ずそれを使う
- tags: 検索用キーワード3〜6個
- kind: 定義 / 疑問 / 気づき / 手順 のいずれか
- 疑問には可能な範囲で答えもsummaryに含める
JSON配列のみを出力。`;

const MODELS = ["gemini-2.5-flash-lite", "gemini-3.5-flash-lite", "gemini-2.5-flash", "gemini-3.6-flash"];

/** 1モデルを試す。使えないモデルなら null を返し、次を試させる */
async function tryModel(model, parts, key) {
  const proxy = DB.settings.proxy;
  const url = proxy
    ? proxy
    : `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const headers = { "Content-Type": "application/json" };
  if (!proxy) headers["x-goog-api-key"] = key;
  let res;
  try {
    res = await fetch(url, {
      method: "POST", headers,
      body: JSON.stringify({ contents: [{ parts }], generationConfig: { responseMimeType: "application/json" } }),
    });
  } catch (_) {
    throw new Error(proxy ? "中継サーバーに接続できませんでした。URLをご確認ください。"
                          : "Googleに接続できませんでした。通信環境をご確認ください。");
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || `HTTP ${res.status}`;
    // このモデルが無い/使えないだけなら次のモデルへ
    if (res.status === 404 || /not found|not supported|does not exist/i.test(msg)) return null;
    if (res.status === 401 || (res.status === 400 && /API key not valid|invalid authentication/i.test(msg)))
      throw new Error("キーが受け付けられませんでした。AI Studio でキーに制限を設定するか、作り直してください。\n" + msg);
    if (res.status === 403) throw new Error("このキーでは使えませんでした。Google AI Studio でキーを作り直してください。\n" + msg);
    if (res.status === 429) throw new Error("無料枠の上限に達しました。時間をおくか、キーを消して簡易整理をお使いください。");
    throw new Error(`Googleからの返答: ${msg}`);
  }

  const cand = data.candidates?.[0];
  if (!cand) {
    const blocked = data.promptFeedback?.blockReason;
    throw new Error(blocked ? `内容が安全フィルタで止められました (${blocked})` : "空の返答が返りました。もう一度お試しください。");
  }
  const raw = (cand.content?.parts || []).map((p) => p.text || "").join("").trim();
  if (!raw) throw new Error("読み取れる返答がありませんでした。写真を撮り直すか、文字で書いてお試しください。");

  let arr;
  try { arr = JSON.parse(raw.replace(/```json|```/g, "").trim()); }
  catch (_) { throw new Error("返答の形式が想定と違いました。もう一度お試しください。"); }
  if (!Array.isArray(arr)) arr = [arr];
  arr = arr.filter((c) => c && c.title && c.summary);
  if (!arr.length) throw new Error("カードにできる内容が見つかりませんでした。");
  return arr;
}

async function organizeAI(text, image, key) {
  const parts = [{ text: PROMPT + (cats().length ? `\n既存カテゴリ: ${cats().join(" / ")}` : "") +
    (image ? "\n添付は手書きまたは印刷された学習メモの写真です。書かれている内容を読み取って整理してください。" : "") +
    (text ? `\n\n---- 学習メモ ----\n${text}` : "") +
    '\n\n出力例: [{"title":"連鎖律","summary":"...","category":"数学","tags":["微分"],"kind":"定義"}]' }];
  if (image) parts.push({ inline_data: { mime_type: image.type || "image/jpeg", data: image.b64 } });

  if (DB.settings.proxy) {
    const out = await tryModel("proxy", parts, "");
    if (out) return out;
    throw new Error("中継サーバーから応答がありませんでした。");
  }
  const order = DB.settings.model ? [DB.settings.model, ...MODELS.filter((m) => m !== DB.settings.model)] : MODELS;
  for (const m of order) {
    const out = await tryModel(m, parts, key);
    if (out) {
      if (DB.settings.model !== m) { DB.settings.model = m; save(); }
      return out;
    }
  }
  throw new Error("使えるモデルが見つかりませんでした。キーを作り直すか、キーを消して簡易整理をお使いください。");
}

/** 設定画面の接続テスト */
async function testKey() {
  const key = DB.settings.apiKey;
  if (!key && !DB.settings.proxy) return toast("キーも中継サーバーも設定されていません");
  toast("接続を確かめています…");
  try {
    const out = await organizeAI("光合成は葉緑体で行われる", null, key);
    toast(`つながりました（${DB.settings.model} / ${out.length}枚）`);
  } catch (e) {
    tmp.err = e.message; render();
    alert("接続できませんでした。\n\n" + e.message);
  }
}

/* 写真の文字起こし(キーなし用)。Tesseract を必要になったときだけ読み込む */
let tessLoaded = false;
function loadTesseract() {
  if (tessLoaded) return Promise.resolve();
  return new Promise((ok, ng) => {
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";
    s.onload = () => { tessLoaded = true; ok(); };
    s.onerror = () => ng(new Error("読み取り機能を読み込めませんでした。通信環境をご確認ください。"));
    document.head.appendChild(s);
  });
}
async function ocr(file, onProgress) {
  await loadTesseract();
  const r = await Tesseract.recognize(file, "jpn", {
    logger: (m) => { if (m.status === "recognizing text") onProgress(Math.round(m.progress * 100)); },
  });
  return (r.data.text || "").replace(/\s*\n\s*/g, "\n").trim();
}

/* ========== 見本 ========== */
const SAMPLES = [
  { title: "連鎖律", kind: "定義", category: "数学",
    summary: "合成関数 y=f(g(x)) の微分は、外側の微分と内側の微分を掛け合わせる。dy/dx = dy/du × du/dx。単位変換(km→m→cm)で換算率を掛け合わせるのと同じ形。",
    tags: ["連鎖律", "合成関数", "微分", "dy/dx"], stage: 6, reps: 7, mastered: true },
  { title: "ubiquitous", kind: "定義", category: "英語",
    summary: "「どこにでもある、遍在する」。ラテン語 ubique(いたるところに)が語源。ubiquitous computing(あらゆる場所に計算機がある状態)のように、技術文脈で頻出する。",
    tags: ["ubiquitous", "英単語", "語源", "遍在"], stage: 5, reps: 5, mastered: true },
  { title: "光合成の2段階", kind: "手順", category: "生物",
    summary: "①明反応：チラコイドで光エネルギーからATPとNADPHをつくる。②カルビン回路：ストロマでそれらを使いCO2から有機物を合成する。光が要るのは前半だけ。",
    tags: ["光合成", "明反応", "カルビン回路", "チラコイド"], stage: 3, reps: 3, mastered: false, dueIn: 0 },
  { title: "なぜ大政奉還を?", kind: "疑問", category: "歴史",
    summary: "徳川慶喜が1867年に政権を朝廷へ返した理由。武力討幕の名目を失わせ、新体制でも徳川が主導権を保つ狙いがあったとされる。結果は王政復古の大号令で覆された。",
    tags: ["大政奉還", "徳川慶喜", "1867年", "王政復古"], stage: 1, reps: 1, mastered: false, dueIn: 0 },
  { title: "非同期処理は待てる", kind: "気づき", category: "プログラミング",
    summary: "await は「処理を止める」のではなく「その関数の続きを後回しにする」。他の処理は動き続けるので、順番に書けるのに固まらない。電話を保留にして別の作業をする感覚。",
    tags: ["非同期", "await", "Promise", "JavaScript"], stage: 2, reps: 2, mastered: false, dueIn: 2 },
  { title: "分散と標準偏差", kind: "定義", category: "数学",
    summary: "分散は偏差の2乗の平均、標準偏差はその平方根。2乗するのは正負の打ち消しを防ぐため、平方根に戻すのは元のデータと単位を揃えるため。",
    tags: ["分散", "標準偏差", "偏差", "統計"], stage: 4, reps: 4, mastered: false, dueIn: 5 },
];
function addSamples() {
  const now = Date.now();
  const made = SAMPLES.map((c, i) => ({
    id: "sample-" + i, title: c.title, summary: c.summary, category: c.category, tags: c.tags, kind: c.kind,
    created: now + i, stage: c.stage, reps: c.reps, mastered: c.mastered,
    next: now + (c.dueIn ?? 0) * DAY,
    surpriseAt: c.mastered ? now + (i % 2 ? 0 : 6 * DAY) : null,
    history: Array.from({ length: c.reps }, (_, k) => ({ t: now - (c.reps - k) * 3 * DAY, score: k % 3 === 0 ? 2 : 3 })),
    sample: true,
  }));
  DB.notes = [...made.filter((m) => !DB.notes.some((n) => n.id === m.id)), ...DB.notes];
  save();
}
const hasSamples = () => DB.notes.some((n) => n.sample);

/* ========== 復習 ========== */
function grade(id, score) {
  const now = Date.now();
  DB.notes = DB.notes.map((n) => {
    if (n.id !== id) return n;
    const history = [...n.history, { t: now, score }];
    const nextSurprise = () => now + (DB.settings.surpriseEvery + Math.floor(Math.random() * 10)) * DAY;
    if (n.mastered) {
      if (score === 1) return { ...n, mastered: false, stage: 1, next: now + DAY, surpriseAt: null, reps: n.reps + 1, history };
      return { ...n, reps: n.reps + 1, surpriseAt: nextSurprise(), history };
    }
    let stage = n.stage;
    if (score === 1) stage = Math.max(0, stage - 2);
    else if (score === 3) stage += 1;
    const mastered = stage >= MASTER_STAGE;
    return { ...n, stage, mastered, reps: n.reps + 1, next: now + interval(stage) * DAY,
             surpriseAt: mastered ? nextSurprise() : null, history };
  });
  const k = todayKey();
  DB.log[k] = (DB.log[k] || 0) + 1;
  save();
}

/* ========== 画面 ========== */
let view = "shelf";
let tmp = { cat: "すべて", q: "", kind: "すべて", ri: 0, shown: false, preview: null,
            image: null, busy: false, err: "", open: null, confirm: "", showKey: false };

const HEAD = { shelf: ["COLLECTION", "書 架"], review: ["RECALL", "復 習"], add: ["ACQUISITION", "受 入"],
               find: ["CATALOG", "検 索"], me: ["REGISTER", "記 録"] };
const TABS = [["shelf", "▤", "書架"], ["review", "◷", "復習"], ["add", "✎", "受入"], ["find", "⌕", "検索"], ["me", "❖", "記録"]];

function cardHTML(n, q) {
  const hl = (t) => {
    t = esc(t);
    if (!q) return t;
    const i = t.toLowerCase().indexOf(esc(q).toLowerCase());
    return i < 0 ? t : t.slice(0, i) + "<mark>" + t.slice(i, i + q.length) + "</mark>" + t.slice(i + q.length);
  };
  const over = !n.mastered && n.next <= Date.now();
  return `<button class="card" style="border-left-color:${hue(n.category)}" data-open="${n.id}">
    <p class="card-t serif">${hl(n.title)}</p><p class="card-x">${hl(n.summary)}</p>
    <div class="meta"><span class="tag cat">${esc(n.category)}</span><span class="tag">${esc(n.kind)}</span>
    ${n.mastered ? '<span class="tag mst">習得済み</span>'
      : `<span class="tag${over ? " due" : ""}">${over ? "復習待ち" : fmtDate(n.next)}</span>`}
    <span class="tag mono">×${n.reps}</span></div></button>`;
}

function viewShelf() {
  const m = DB.notes.filter((n) => n.mastered), xp = xpOf(), r = rankOf(xp);
  const list = DB.notes.filter((n) => tmp.cat === "すべて" || n.category === tmp.cat).slice(0, 60);
  const cs = cats();
  return `<section class="sec"><div class="shelf">
    <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:12px">
      <div><div style="font-size:9.5px;letter-spacing:.26em;color:var(--dim)">LV.${r.cur.lv}</div>
      <div class="serif" style="font-size:21px;letter-spacing:.14em">${r.cur.n}</div></div>
      <div style="text-align:right"><span class="mono" style="font-size:25px;color:var(--brass)">${m.length}</span>
      <span style="font-size:11px;color:var(--dim)"> / ${DB.notes.length} 冊</span></div></div>
    <div class="spines">${m.length ? m.slice(0, 88).map((n, i) =>
      `<span class="spine" style="height:${26 + (n.title.length * 7) % 22}px;background:${hue(n.category)};animation-delay:${i * 12}ms"></span>`).join("")
      : '<span style="font-size:11.5px;color:var(--dim)">まだ蔵書はありません。復習で「完璧」を重ねると背表紙が並びます。</span>'}</div>
    <div class="bar"><i style="width:${r.pct}%"></i></div>
    <div style="display:flex;justify-content:space-between;font-size:9.5px;color:var(--dim);margin-top:6px">
      <span class="mono">${xp} pt</span><span>${r.next ? `次: ${r.next.n} まで ${r.next.need - xp}` : "最高位"}</span></div>
    </div></section>
  <section class="sec"><div class="grid">
    <div class="stat"><b class="mono" style="color:${dueList().length ? "var(--seal)" : "inherit"}">${dueList().length}</b><span>復習待ち</span></div>
    <div class="stat"><b class="mono" style="color:${surpriseList().length ? "var(--brass)" : "inherit"}">${surpriseList().length}</b><span>抜き打ち</span></div>
    <div class="stat"><b class="mono">${DB.log[todayKey()] || 0}</b><span>今日</span></div></div></section>
  <section class="sec"><h2 class="sec-t">蔵書</h2>
    ${cs.length ? `<div class="xs">${["すべて", ...cs].map((c) =>
      `<button class="chip${tmp.cat === c ? " on" : ""}" data-cat="${esc(c)}">${esc(c)}</button>`).join("")}</div>` : ""}
    ${list.length ? list.map((n) => cardHTML(n)).join("")
      : `<div class="empty"><span class="g">▤</span>書架は空です。<br>「受入」からメモを登録してください。</div>
         <button class="btn ghost" data-act="samples">見本を6枚入れて動きを見る</button>`}
  </section>`;
}

function buildQueue() {
  tmp.queue = [...surpriseList().map((n) => ({ id: n.id, s: 1 })), ...dueList().map((n) => ({ id: n.id, s: 0 }))]
    .slice(0, DB.settings.dailyCap);
  tmp.ri = 0; tmp.shown = false;
}
function viewReview() {
  if (!tmp.queue) buildQueue();
  const q = tmp.queue;
  const item = q[tmp.ri];
  const cur = item ? { n: DB.notes.find((x) => x.id === item.id), s: item.s } : null;
  if (!cur || !cur.n) {
    const rest = dueList().length + surpriseList().length;
    return `<div class="empty"><span class="g">✓</span>今日の復習は終わりました。<br>
      <span style="font-size:11.5px">次のカードは忘却曲線に沿って戻ってきます。</span></div>
      ${rest ? `<button class="btn" data-act="more">まだ${rest}枚あります — 続ける</button>` : ""}`;
  }
  return `<div style="display:flex;justify-content:space-between;margin-bottom:12px;font-size:11px;color:var(--dim)">
    <span>${cur.s ? "抜き打ちチェック" : `${esc(cur.n.category)} · ${interval(cur.n.stage)}日間隔`}</span>
    <span class="mono">${tmp.ri + 1} / ${q.length}</span></div>
  <div class="face"${cur.s ? ' style="border-top:4px solid var(--brass)"' : ""}>
    <p class="serif" style="font-size:21px;font-weight:700;line-height:1.5;margin:0;text-align:center">${esc(cur.n.title)}</p>
    ${tmp.shown ? `<p style="font-size:14px;line-height:1.85;margin-top:18px;color:#3A3F48">${esc(cur.n.summary)}</p>`
      : '<p style="text-align:center;font-size:12px;color:#7A8090;margin-top:20px">内容を思い出してから開いてください</p>'}</div>
  ${tmp.shown ? `<div class="rate">
      <button data-rate="1" style="border-color:#5E3A38"><b>△</b>あいまい</button>
      <button data-rate="2" style="border-color:#5E5433"><b>○</b>思い出せた</button>
      <button data-rate="3" style="border-color:#3A5A50"><b>◎</b>完璧</button></div>
    <p class="note" style="margin-top:12px">${cur.s ? "「あいまい」を選ぶと習得済みから外れ、翌日から学習し直します。"
      : "評価に応じて次回の間隔が変わります(1→2→4→7→15→30日…)。"}</p>`
    : '<button class="btn" data-act="show">答えを見る</button>'}`;
}

function viewAdd() {
  if (tmp.preview) {
    const cs = cats();
    return `<p class="${tmp.fromPhoto ? "err" : "note"}" style="margin-bottom:14px">${
      tmp.fromPhoto
        ? "写真から読み取りました。読み間違いが多い場合は、下の欄を直すか「メモに戻る」で撮り直してください。"
        : "" }${tmp.preview.length}枚に分けました。おかしいところは直してから収蔵してください。</p>
    ${tmp.preview.map((c, i) => `<div style="background:var(--shelf);border-left:3px solid ${hue(c.category)};border-radius:3px;padding:12px;margin-bottom:12px">
      <span class="lbl">見出し</span>
      <input class="in" data-pf="title" data-i="${i}" value="${esc(c.title)}" style="font-size:15px">
      <span class="lbl" style="margin-top:10px">内容</span>
      <textarea class="in" data-pf="summary" data-i="${i}" rows="3" style="font-size:14px">${esc(c.summary)}</textarea>
      <span class="lbl" style="margin-top:10px">分野</span>
      <input class="in" data-pf="category" data-i="${i}" value="${esc(c.category)}" list="catlist" style="font-size:14px">
      ${cs.length ? `<div class="xs" style="margin:8px 0 0">${cs.map((x) =>
        `<button class="chip${c.category === x ? " on" : ""}" data-setcat="${i}|${esc(x)}">${esc(x)}</button>`).join("")}</div>` : ""}
      <div style="display:flex;gap:6px;margin-top:10px">${KINDS.map((k) =>
        `<button class="chip${c.kind === k ? " on" : ""}" style="flex:1" data-setkind="${i}|${k}">${k}</button>`).join("")}</div>
      <button class="chip" style="margin-top:10px;color:var(--seal);border-color:#5E3A38" data-delpre="${i}">このカードを消す</button>
    </div>`).join("")}
    <datalist id="catlist">${cs.map((x) => `<option value="${esc(x)}">`).join("")}</datalist>
    <button class="btn" data-act="commit">書架に収める</button>
    <button class="btn ghost" data-act="redo">メモに戻る</button>`;
  }

  const hasKey = !!(DB.settings.apiKey || DB.settings.proxy);
  return `<label class="lbl" for="memo">メモ</label>
  <textarea id="memo" class="in" rows="9" placeholder="授業や本で拾ったことを、そのまま書いてください。

例)
連鎖律: 合成関数の微分
疑問: なぜΔy/Δu×Δu/Δxに分解できる?
気づき: 単位変換(km→m)と同じ考え方かも">${esc(tmp.text || "")}</textarea>
  <input type="file" id="pic" accept="image/*" style="display:none">
  <input type="file" id="cam" accept="image/*" capture="environment" style="display:none">
  ${tmp.image
    ? `<button class="btn ghost" data-act="pick">📷 ${esc(tmp.image.name.slice(0, 20))} — 選び直す</button>`
    : `<div style="display:flex;gap:8px;margin-top:8px">
        <button class="btn ghost" style="margin-top:0" data-act="cam">📷 撮る</button>
        <button class="btn ghost" style="margin-top:0" data-act="pick">🖼 写真から選ぶ</button>
      </div>`}
  ${!hasKey ? `<div style="background:var(--shelf);border-radius:3px;padding:12px;margin-top:10px">
      <div style="font-size:12.5px;font-weight:600;margin-bottom:6px">✍️ 手書きのメモを取り込むには</div>
      <p class="note" style="margin:0">
        アプリ内蔵の読み取りは活字用で、手書きはほとんど読めません。
        かわりに<b style="color:var(--paper)">端末の文字認識</b>をお使いください。手書きにも強く、無料です。<br><br>
        <b style="color:var(--paper)">iPhone</b>：写真アプリで開く → 右下のテキスト認識マーク → 長押しして「すべて選択」→「コピー」<br>
        <b style="color:var(--paper)">Android</b>：Googleフォトで開く → Googleレンズ →「テキスト」→ 選択してコピー<br><br>
        コピーしたら、上のメモ欄を長押しして貼り付け、「整理してカードにする」を押してください。
      </p></div>` : ""}
  ${tmp.image && hasKey ? '<p class="note" style="margin-top:7px">写真は読み取りにのみ使い、保存しません。文字だけが書架に残ります。</p>' : ""}
  <button class="btn" data-act="organize"${tmp.busy ? " disabled" : ""}>${tmp.busy ? `<span class="spin"></span> ${esc(tmp.busy)}` : "整理してカードにする"}</button>
  ${tmp.err ? `<p class="err">${esc(tmp.err)}</p>
    ${(tmp.text || "").trim() ? '<button class="btn ghost" data-act="usesimple">AIを使わず簡易整理でカードにする</button>' : ""}` : ""}
  <p class="note" style="margin-top:18px">断片的で構いません。見出し・分野・検索タグは自動で付き、収蔵の前に手直しできます。
  ${hasKey ? "AIで整理する設定になっています。" : "現在はキーなしの簡易整理です。要約はされず、手書き写真も読めません。「記録」でAIキーを登録すると解決します。"}</p>`;
}

function viewFind() {
  const s = tmp.q.trim().toLowerCase();
  const hits = DB.notes.filter((n) => {
    if (tmp.kind !== "すべて" && n.kind !== tmp.kind) return false;
    if (!s) return true;
    return [n.title, n.summary, n.category, ...(n.tags || [])].join(" ").toLowerCase().includes(s);
  });
  const tc = {};
  DB.notes.forEach((n) => (n.tags || []).forEach((t) => (tc[t] = (tc[t] || 0) + 1)));
  const top = Object.entries(tc).sort((a, b) => b[1] - a[1]).slice(0, 14);
  return `<input class="in" id="q" value="${esc(tmp.q)}" placeholder="用語・見出し・カテゴリで探す" inputmode="search">
  <div class="xs" style="margin-top:12px">${["すべて", ...KINDS].map((k) =>
    `<button class="chip${tmp.kind === k ? " on" : ""}" data-kind="${k}">${k}</button>`).join("")}</div>
  ${!s && top.length ? `<section class="sec"><h2 class="sec-t">よく出る用語</h2>
    <div style="display:flex;flex-wrap:wrap;gap:7px">${top.map(([t, c]) =>
      `<button class="chip" data-tag="${esc(t)}">${esc(t)} <span class="mono" style="opacity:.55">${c}</span></button>`).join("")}</div></section>` : ""}
  <p class="note" style="margin:16px 0 10px">${hits.length}件</p>
  <div id="hits">${hits.length ? hits.map((n) => cardHTML(n, tmp.q.trim())).join("")
    : '<div class="empty"><span class="g">⌕</span>該当なし。別の用語で探すか、受入から登録してください。</div>'}</div>`;
}

function viewMe() {
  const s = DB.settings, xp = xpOf(), r = rankOf(xp);
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(Date.now() - i * DAY).toISOString().slice(0, 10);
    days.push([d, DB.log[d] || 0]);
  }
  const max = Math.max(1, ...days.map((x) => x[1]));
  const cc = {};
  DB.notes.forEach((n) => (cc[n.category] = (cc[n.category] || 0) + 1));
  const byCat = Object.entries(cc).sort((a, b) => b[1] - a[1]);

  return `<section class="sec"><h2 class="sec-t">階梯</h2><div class="shelf">
    <div class="serif" style="font-size:26px;letter-spacing:.12em">${r.cur.n}</div>
    <div style="font-size:10px;color:var(--dim);letter-spacing:.2em;margin-top:2px">LEVEL ${r.cur.lv} · ${xp} pt</div>
    <div class="bar"><i style="width:${r.pct}%"></i></div>
    <p class="note" style="margin-top:8px">習得済み1枚=12pt / 学習中1枚=3pt / 復習1回=2pt</p></div></section>

  <section class="sec"><h2 class="sec-t">この2週間の復習</h2>
    <div style="display:flex;align-items:flex-end;gap:4px;height:62px">${days.map(([d, v]) =>
      `<div title="${d}: ${v}" style="flex:1;height:${(v / max) * 100}%;min-height:3px;background:${v ? "var(--brass)" : "var(--line)"};border-radius:2px 2px 0 0"></div>`).join("")}</div>
    <div style="display:flex;justify-content:space-between;font-size:9.5px;color:var(--dim);margin-top:5px"><span>14日前</span><span>今日</span></div></section>

  ${byCat.length ? `<section class="sec"><h2 class="sec-t">分野別</h2>${byCat.map(([c, n]) =>
    `<div class="row"><span style="font-size:13.5px;display:flex;align-items:center;gap:8px">
      <span style="width:3px;height:15px;background:${hue(c)};border-radius:2px"></span>${esc(c)}</span>
      <span class="mono" style="color:var(--dim);font-size:13px">${n}</span></div>`).join("")}</section>` : ""}

  <section class="sec"><h2 class="sec-t">通知</h2>
    <div class="row"><span style="font-size:13.5px">復習を知らせる</span>
      <button class="chip${s.notifyOn ? " on" : ""}" data-act="tgl-notify">${s.notifyOn ? "オン" : "オフ"}</button></div>
    <div class="row"><span style="font-size:13.5px">知らせる時刻</span>
      <input type="time" class="in" style="width:128px;padding:8px 10px;font-size:15px" id="ntime" value="${s.notifyTime}"></div>
    <div class="row"><span style="font-size:13.5px">アラーム音<br><span class="note">知らせるときに音を鳴らす</span></span>
      <button class="chip${s.alarmOn ? " on" : ""}" data-act="tgl-alarm">${s.alarmOn ? "オン" : "オフ"}</button></div>
    ${s.alarmOn ? `<div style="padding:13px 0;border-bottom:1px solid var(--shelf2)">
      <span class="lbl" style="margin-bottom:9px">音の種類</span>
      <div style="display:flex;gap:7px">${Object.entries(TONES).map(([k, t]) =>
        `<button class="chip${s.alarmTone === k ? " on" : ""}" style="flex:1" data-tone="${k}">${t.label}</button>`).join("")}</div></div>
      <button class="btn ghost" data-act="test-alarm">♪ 音を鳴らしてみる</button>` : ""}
    <button class="btn ghost" data-act="perm">端末の通知を許可する</button>
    <p class="note" style="margin-top:8px">ホーム画面に追加すると通知が届きやすくなります。${s.alarmOn ? "音はマナーモード中は鳴りません。" : ""}</p></section>

  <section class="sec"><h2 class="sec-t">復習の設定</h2>
    <div class="row"><span style="font-size:13.5px">1日に出す枚数<br><span class="note">多すぎると続きません</span></span>
      <input type="number" min="5" max="100" class="in" style="width:82px;padding:8px 10px;font-size:15px" id="cap" value="${s.dailyCap}"></div>
    <div class="row"><span style="font-size:13.5px">抜き打ちの間隔<br><span class="note">習得済みを再確認する目安(日)</span></span>
      <input type="number" min="3" max="120" class="in" style="width:82px;padding:8px 10px;font-size:15px" id="sur" value="${s.surpriseEvery}"></div></section>

  <section class="sec"><h2 class="sec-t">AIで整理する(任意・無料)</h2>
    <span class="lbl">Gemini APIキー</span>
    <div style="display:flex;gap:7px">
      <input class="in" id="key" type="${tmp.showKey ? "text" : "password"}" placeholder="AQ. または AIza で始まるキー"
        value="${esc(s.apiKey)}" autocomplete="off" spellcheck="false">
      <button class="chip" data-act="tgl-key">${tmp.showKey ? "隠す" : "表示"}</button></div>
    <button class="btn ghost" data-act="paste">📋 コピーしたキーを貼り付ける</button>
    <p class="note" style="margin-top:8px">${
      !s.apiKey ? "未設定です。手書き写真の読み取りには登録が必要です。"
      : /^(AQ\.|AIza)[\w.-]{20,}$/.test(s.apiKey) ? "✓ 形式は正しそうです。下のボタンで動作を確かめてください。"
      : "⚠ 前後に空白や改行が混ざっていないか確認してください。"}</p>
    <p class="note" style="margin-top:8px">
      aistudio.google.com で無料のキーを発行できます。支払い設定をしなければ課金されません。
      登録すると要約とカテゴリ分けの精度が上がり、手書きの写真も読み取れます。
      キーはこの端末にだけ保存します。無料枠では入力内容がGoogleの改善に使われる場合があるため、他人の個人情報は入れないでください。</p>
    <span class="lbl" style="margin-top:16px">または 中継サーバーのURL</span>
    <input class="in" id="proxy" placeholder="https://xxxx.workers.dev" value="${esc(s.proxy)}"
      autocomplete="off" spellcheck="false" inputmode="url">
    <p class="note" style="margin-top:8px">中継サーバーを立てた場合はこちらだけ入力してください。キー欄は空のままで動きます。</p>
    <button class="btn ghost" data-act="testkey">つながるか確かめる</button>
    ${s.model ? `<p class="note" style="margin-top:8px">使用中のモデル: <span class="mono">${esc(s.model)}</span></p>` : ""}
    ${tmp.err ? `<p class="err">${esc(tmp.err)}</p>` : ""}</section>

  <section class="sec"><h2 class="sec-t">蔵書の管理</h2>
    ${hasSamples()
      ? '<button class="btn ghost" data-act="rm-samples">見本カードを消す</button>'
      : '<button class="btn ghost" data-act="samples">見本カードを入れる</button>'}
    <button class="btn ghost" data-act="export">バックアップを書き出す</button>
    <input type="file" id="imp" accept="application/json" style="display:none">
    <button class="btn ghost" data-act="import">バックアップを読み込む</button>
    <p class="note" style="margin-top:8px">データはこの端末の中だけにあります。機種変更の前に書き出してください。</p>
    ${tmp.confirm === "clear"
      ? `<p class="err">${DB.notes.length}枚のカードと復習履歴がすべて消えます。元に戻せません。</p>
         <button class="btn seal" data-act="clear-yes">消す</button>
         <button class="btn ghost" data-act="cancel">やめる</button>`
      : '<button class="btn ghost" style="margin-top:14px" data-act="clear">すべての記録を消す</button>'}</section>`;
}

function sheetHTML(n) {
  const cs = { 1: ["あいまい", "var(--seal)"], 2: ["思い出せた", "var(--brass)"], 3: ["完璧", "var(--moss)"] };
  return `<div class="scrim" data-act="close-sheet"><div class="sheet" data-stop>
    <div style="width:34px;height:3px;background:var(--border);border-radius:2px;margin:0 auto 18px"></div>
    <div style="display:flex;gap:7px;margin-bottom:12px;flex-wrap:wrap">
      <span class="tag" style="background:${hue(n.category)};color:#fff">${esc(n.category)}</span>
      <span class="tag dark">${esc(n.kind)}</span>${n.mastered ? '<span class="tag mst">習得済み</span>' : ""}</div>
    <h2 class="serif" style="font-size:22px;line-height:1.45;margin:0 0 14px">${esc(n.title)}</h2>
    <p style="font-size:14.5px;line-height:1.95;color:#C8CEDA;margin:0">${esc(n.summary)}</p>
    ${(n.tags || []).length ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:16px">${
      n.tags.map((t) => `<span class="tag dark">#${esc(t)}</span>`).join("")}</div>` : ""}
    <div class="row" style="margin-top:20px"><span class="note">次の復習</span>
      <span class="mono" style="font-size:13px">${n.mastered ? (n.surpriseAt ? "抜き打ち " + fmtDate(n.surpriseAt) : "—") : fmtDate(n.next)}</span></div>
    <div class="row"><span class="note">間隔</span><span class="mono" style="font-size:13px">${interval(n.stage)}日</span></div>
    <div class="row"><span class="note">復習回数</span><span class="mono" style="font-size:13px">${n.reps}</span></div>
    ${n.history.length ? `<div style="margin-top:16px"><div class="note" style="margin-bottom:8px">評価の履歴</div>
      <div style="display:flex;gap:4px;flex-wrap:wrap">${n.history.slice(-30).map((h) =>
        `<span title="${new Date(h.t).toLocaleDateString("ja-JP")} ${cs[h.score][0]}" style="width:9px;height:9px;border-radius:2px;background:${cs[h.score][1]}"></span>`).join("")}</div></div>` : ""}
    ${tmp.confirm === "del"
      ? `<button class="btn seal" style="margin-top:22px" data-act="del-yes">除籍する</button>
         <button class="btn ghost" data-act="cancel">やめる</button>`
      : '<button class="btn ghost" style="margin-top:22px" data-act="del">このカードを除籍する</button>'}
    <button class="btn ghost" data-act="close-sheet">閉じる</button></div></div>`;
}

function render() {
  $("#eyebrow").textContent = HEAD[view][0];
  $("#title").textContent = HEAD[view][1];
  const v = { shelf: viewShelf, review: viewReview, add: viewAdd, find: viewFind, me: viewMe }[view];
  $("#main").innerHTML = v();
  const b = dueList().length + surpriseList().length;
  $("#nav").innerHTML = TABS.map(([k, g, l]) =>
    `<button class="${view === k ? "on" : ""}" data-tab="${k}" aria-label="${l}"><span class="g">${g}</span>${l}${
      k === "review" && b ? `<span class="badge">${b > 99 ? "99+" : b}</span>` : ""}</button>`).join("");
  document.querySelector(".scrim")?.remove();
  if (tmp.open) document.body.insertAdjacentHTML("beforeend", sheetHTML(tmp.open));
}

/* ========== 操作 ========== */
document.addEventListener("click", async (e) => {
  const t = e.target.closest("[data-tab],[data-act],[data-open],[data-cat],[data-kind],[data-tag],[data-rate],[data-tone],[data-setcat],[data-setkind],[data-delpre]");
  if (!t) return;
  if (t.classList.contains("scrim") && e.target.closest(".sheet")) return;
  const d = t.dataset;

  if (d.tab) {
    view = d.tab; tmp.err = ""; tmp.confirm = "";
    if (d.tab === "review") buildQueue();
    return render();
  }
  if (d.open) { tmp.open = DB.notes.find((n) => n.id === d.open); tmp.confirm = ""; return render(); }
  if (d.cat) { tmp.cat = d.cat; return render(); }
  if (d.kind) { tmp.kind = d.kind; return render(); }
  if (d.tag) { tmp.q = d.tag; return render(); }
  if (d.setcat) { const [i, v] = d.setcat.split("|"); tmp.preview[+i].category = v; return render(); }
  if (d.setkind) { const [i, v] = d.setkind.split("|"); tmp.preview[+i].kind = v; return render(); }
  if (d.delpre) {
    tmp.preview.splice(+d.delpre, 1);
    if (!tmp.preview.length) { tmp.preview = null; toast("カードがなくなりました"); }
    return render();
  }
  if (d.tone) { DB.settings.alarmTone = d.tone; save(); playAlarm(d.tone); return render(); }
  if (d.rate) { grade(tmp.queue[tmp.ri].id, +d.rate); tmp.ri++; tmp.shown = false; return render(); }

  switch (d.act) {
    case "show": tmp.shown = true; return render();
    case "more": buildQueue(); return render();
    case "close-sheet": tmp.open = null; tmp.confirm = ""; return render();
    case "del": tmp.confirm = "del"; return render();
    case "del-yes":
      DB.notes = DB.notes.filter((n) => n.id !== tmp.open.id); save();
      tmp.open = null; tmp.confirm = ""; toast("カードを除籍しました"); return render();
    case "cancel": tmp.confirm = ""; return render();
    case "pick": return $("#pic").click();
    case "cam": return $("#cam").click();
    case "redo": tmp.preview = null; tmp.fromPhoto = false; return render();
    case "commit": {
      const now = Date.now();
      const made = tmp.preview.map((c, i) => ({
        id: uid(), title: String(c.title || "無題").slice(0, 40), summary: c.summary || "",
        category: c.category || "未分類", tags: Array.isArray(c.tags) ? c.tags.slice(0, 8) : [],
        kind: KINDS.includes(c.kind) ? c.kind : "定義", created: now + i,
        stage: 0, reps: 0, mastered: false, next: now, surpriseAt: null, history: [],
      }));
      DB.notes = [...made, ...DB.notes]; save();
      toast(`${made.length}枚を書架に収めました`);
      tmp.preview = null; tmp.text = ""; tmp.image = null; tmp.fromPhoto = false; return render();
    }
    case "organize": return organize();
    case "tgl-notify": DB.settings.notifyOn = !DB.settings.notifyOn; save(); return render();
    case "tgl-alarm":
      DB.settings.alarmOn = !DB.settings.alarmOn; save();
      if (DB.settings.alarmOn) playAlarm(DB.settings.alarmTone);
      return render();
    case "test-alarm": if (!playAlarm(DB.settings.alarmTone)) toast("この端末では音を鳴らせません"); return;
    case "tgl-key": tmp.showKey = !tmp.showKey; return render();
    case "perm": {
      if (!("Notification" in window)) return toast("この端末では通知を使えません");
      const p = await Notification.requestPermission();
      return toast(p === "granted" ? "通知を許可しました" : "通知は許可されていません");
    }
    case "samples": addSamples(); toast("見本を6枚入れました"); return render();
    case "rm-samples":
      DB.notes = DB.notes.filter((n) => !n.sample); save();
      toast("見本を消しました"); return render();
    case "paste": {
      try {
        const v = (await navigator.clipboard.readText()).trim();
        if (!v) return toast("コピーされていません");
        DB.settings.apiKey = v; save(); tmp.err = ""; render();
        return toast("貼り付けました");
      } catch (_) { return toast("貼り付けできません。欄を長押しして貼り付けてください"); }
    }
    case "testkey": tmp.err = ""; render(); return testKey();
    case "usesimple": {
      const t2 = (tmp.text || "").trim();
      if (!t2) { tmp.err = "メモが空です。文字を入力してください。"; return render(); }
      tmp.preview = organizeLocal(t2); tmp.err = ""; return render();
    }
    case "export": {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([JSON.stringify(DB)], { type: "application/json" }));
      a.download = `記憶図書館-${todayKey()}.json`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000); return;
    }
    case "import": return $("#imp").click();
    case "clear": tmp.confirm = "clear"; return render();
    case "clear-yes":
      DB = clone(DEFAULTS); save(); tmp.confirm = "";
      toast("すべて消しました"); return render();
  }
});


/* 入力の受け取り */
document.addEventListener("input", (e) => {
  const pf = e.target.dataset?.pf;
  if (pf && tmp.preview) { tmp.preview[+e.target.dataset.i][pf] = e.target.value; return; }
  const id = e.target.id;
  if (id === "memo") { tmp.text = e.target.value; return; }
  if (id === "q") {
    tmp.q = e.target.value;
    const s = tmp.q.trim().toLowerCase();
    const hits = DB.notes.filter((n) => (tmp.kind === "すべて" || n.kind === tmp.kind) &&
      (!s || [n.title, n.summary, n.category, ...(n.tags || [])].join(" ").toLowerCase().includes(s)));
    $("#hits").innerHTML = hits.length ? hits.map((n) => cardHTML(n, tmp.q.trim())).join("")
      : '<div class="empty"><span class="g">⌕</span>該当なし。別の用語で探すか、受入から登録してください。</div>';
    return;
  }
  if (id === "ntime") { DB.settings.notifyTime = e.target.value; save(); }
  if (id === "cap") { DB.settings.dailyCap = Math.max(5, +e.target.value || 20); save(); }
  if (id === "sur") { DB.settings.surpriseEvery = Math.max(3, +e.target.value || 14); save(); }
  if (id === "key") { DB.settings.apiKey = e.target.value.trim(); save(); }
  if (id === "proxy") { DB.settings.proxy = e.target.value.trim().replace(/\/$/, ""); save(); }
});

document.addEventListener("change", async (e) => {
  if (e.target.id === "pic" || e.target.id === "cam") {
    const f = e.target.files?.[0]; if (!f) return;
    const b64 = await new Promise((ok) => { const r = new FileReader();
      r.onload = () => ok(String(r.result).split(",")[1]); r.onerror = () => ok(null); r.readAsDataURL(f); });
    if (!b64) { tmp.err = "画像を読み込めませんでした。"; return render(); }
    tmp.image = { b64, type: f.type, name: f.name, file: f }; tmp.err = ""; render();
  }
  if (e.target.id === "imp") {
    const f = e.target.files?.[0]; if (!f) return;
    try {
      const v = JSON.parse(await f.text());
      if (!Array.isArray(v.notes)) throw 0;
      DB = { ...DEFAULTS, ...v, settings: { ...DEFAULTS.settings, ...(v.settings || {}) } };
      save(); toast("バックアップを読み込みました"); render();
    } catch (_) { toast("このファイルは読み込めません"); }
  }
});

/* 整理の実行 */
async function organize() {
  const text = (tmp.text || "").trim();
  if (!text && !tmp.image) return;
  tmp.err = ""; tmp.busy = "整理しています…"; render();
  try {
    const key = DB.settings.apiKey;
    let cards;
    if (key || DB.settings.proxy) {
      cards = await organizeAI(text, tmp.image, key);
    } else if (tmp.image) {
      tmp.busy = "文字を読み取っています…"; render();
      const got = await ocr(tmp.image.file, (p) => { tmp.busy = `文字を読み取っています… ${p}%`;
        const b = document.querySelector('[data-act="organize"]'); if (b) b.innerHTML = `<span class="spin"></span> ${tmp.busy}`; });
      if (!got) throw new Error("文字を読み取れませんでした。明るい場所で、まっすぐ撮り直すか、AIキーの登録をご検討ください。");
      // 読み取った文字はメモ欄に残しつつ、そのままカードまで進む
      tmp.text = [text, got].filter(Boolean).join("\n");
      tmp.image = null;
      tmp.fromPhoto = true;
      cards = organizeLocal(tmp.text);
    } else {
      cards = organizeLocal(text);
    }
    if (!cards.length) throw new Error("整理できる内容がありませんでした。");
    tmp.preview = cards;
  } catch (err) {
    tmp.err = err.message || "整理できませんでした。";
  }
  tmp.busy = false; render();
}


render();
