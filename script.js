/* Enhanced Phishing Link Detector
   - randomized emails
   - fuzzy matching (Levenshtein)
   - synonyms & flexible tokens
   - sound feedback via WebAudio
   - timer progress bar
   - local leaderboard (localStorage)
   - difficulty scaling and hint cost
*/

// ---------- Email templates (some variations) ----------
const baseEmails = [
  {
    from: "support@secure-bank.com",
    subject: "URGENT: Verify your account now",
    body: `Dear Customer,\n\nWe detected unusual activity on your account. Please verify your account immediately by clicking this link:\nhttp://secure-bank.verify-account.xyz/confirm\n\nFailure to do so will result in account suspension.\n\nSincerely,\nSecure Bank Support`,
    flags: [
      { label: "suspicious url", matches: ["http://", "verify-account", "verify", ".xyz", "suspicious link", "http:"] },
      { label: "urgent language", matches: ["urgent", "immediately", "failure", "suspend", "suspension"] },
      { label: "generic greeting", matches: ["dear customer", "customer"] }
    ],
    explain: [
      "URL domain doesn't match the bank's official domain and uses an uncommon TLD (.xyz).",
      "Urgent language 'immediately' / threats of suspension pressure victims to act quickly.",
      "Generic 'Dear Customer' indicates bulk phishing rather than a personalized message."
    ]
  },
  {
    from: "it-helpdesk@company.com",
    subject: "Password Reset Required",
    body: `Hello John,\n\nOur system requires you to reset your password due to a security update.\nClick here to reset: https://company-it-reset.secure-now.net/reset?user=john\n\nIf you didn't request this, reply with your username and password.\n\n-- IT Helpdesk`,
    flags: [
      { label: "mismatched link", matches: ["secure-now.net", "reset?user", "company-it-reset", "https://"] },
      { label: "requests credentials", matches: ["reply with your username", "password", "credentials", "send your"] },
      { label: "suspicious sender", matches: ["it-helpdesk@company.com", "company-it-reset"] }
    ],
    explain: [
      "The link is not the official company domain and likely an impersonation.",
      "Legitimate IT helpdesks will never ask you to reply with your password.",
      "Check sender closely; attackers spoof addresses or use lookalike domains."
    ]
  },
  {
    from: "alerts@paypal-security.com",
    subject: "We updated your account details",
    body: `Hi,\n\nWe updated your account details. To view the changes, go to:\nhttp://paypal.com-security.info/view\n\nNote: This link will expire in 24 hours.\n\nRegards,\nPayPal Security Team`,
    flags: [
      { label: "lookalike domain", matches: ["paypal.com-security.info", "paypal", ".info", "-security"] },
      { label: "expiry pressure", matches: ["expire", "24 hours", "will expire"] },
      { label: "unknown sender domain", matches: [".info", "-security", "alerts@paypal-security.com"] }
    ],
    explain: [
      "The domain looks like PayPal but is actually a different domain (lookalike).",
      "Expiry pressure encourages rushed, unconsidered action.",
      "Unusual TLDs and extra tokens are signs of impersonation."
    ]
  }
];

// create some randomized variations to make repeats less predictable
function generateEmails() {
  const out = [];
  for (const e of baseEmails) {
    // push original
    out.push(JSON.parse(JSON.stringify(e)));
    // create a slight variation: change wording, modify link token, or greeting
    const v = JSON.parse(JSON.stringify(e));
    v.body = v.body.replace("Dear Customer", ["Hello", "Dear User", "Hi there"][Math.floor(Math.random()*3)]);
    v.body = v.body.replace(/\.(xyz|info)/, () => "." + (["xyz","info","online","site"][Math.floor(Math.random()*4)]));
    v.subject = v.subject.replace("URGENT", ["ACTION REQUIRED","IMPORTANT","ATTENTION"][Math.floor(Math.random()*3)]);
    out.push(v);
  }
  return out;
}
let emails = generateEmails();
emails = shuffleArray(emails);

// ---------- game state ----------
let score = 0, lives = 3, level = 1, timeLeft = 30;
let currentIndex = 0, timerInterval = null, matched = [], usedHints = 0;
let baseTime = 30; // starting seconds

// DOM
const elFrom = document.getElementById("email-from");
const elSubject = document.getElementById("email-subject");
const elBody = document.getElementById("email-body");
const elScore = document.getElementById("score");
const elLives = document.getElementById("lives");
const elTimer = document.getElementById("timer");
const elLevel = document.getElementById("level");
const elChips = document.getElementById("chips");
const elFlagInput = document.getElementById("flag-input");
const elAddBtn = document.getElementById("add-flag-btn");
const elStartBtn = document.getElementById("start-btn");
const elNextBtn = document.getElementById("next-btn");
const elRestartBtn = document.getElementById("restart-btn");
const elHintBtn = document.getElementById("hint-btn");
const elMessage = document.getElementById("message");
const elExplain = document.getElementById("explain");
const elExplainList = document.getElementById("explain-list");
const elTimerBar = document.getElementById("timer-bar");
const leaderList = document.getElementById("leader-list");

// ---------- audio (WebAudio beeps) ----------
const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
function beep(freq=440, time=0.08, type='sine') {
  try {
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = type;
    o.frequency.value = freq;
    o.connect(g);
    g.connect(audioCtx.destination);
    g.gain.setValueAtTime(0.0001, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.12, audioCtx.currentTime + 0.01);
    o.start(audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + time);
    o.stop(audioCtx.currentTime + time + 0.02);
  } catch (e) { /* ignore if blocked */ }
}

// ---------- helpers ----------
function shuffleArray(a){ for (let i=a.length-1;i>0;i--){ const j=Math.floor(Math.random()*(i+1)); [a[i],a[j]]=[a[j],a[i]] } return a }

function resetUIForRound(){
  elChips.innerHTML = "";
  elMessage.textContent = "";
  elExplain.classList.add("hidden");
  elExplainList.innerHTML = "";
  elFlagInput.value = "";
  matched = [];
  elBody.style.border = "none";
}

function loadEmail(idx){
  const e = emails[idx];
  elFrom.textContent = e.from;
  elSubject.textContent = e.subject;
  elBody.textContent = e.body;
  resetUIForRound();
  // time scales with level
  timeLeft = Math.max(8, baseTime - (level-1)*3);
  elTimer.textContent = timeLeft;
  updateTimerBar();
}

function highlightPhrase(phrase){
  const bodyText = elBody.textContent;
  const re = new RegExp(escapeRegExp(phrase),'i');
  if (re.test(bodyText)){
    const newHtml = bodyText.replace(re, (m)=>`<span class="highlight">${m}</span>`);
    elBody.innerHTML = newHtml;
  }
}
function highlightClear(){ elBody.textContent = emails[currentIndex].body }

function escapeRegExp(string){ return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// Levenshtein distance (for fuzzy matching)
function levenshtein(a,b){
  a=a.toLowerCase(); b=b.toLowerCase();
  const al=a.length, bl=b.length;
  const dp = Array.from({length:al+1}, ()=> new Array(bl+1).fill(0));
  for(let i=0;i<=al;i++) dp[i][0]=i;
  for(let j=0;j<=bl;j++) dp[0][j]=j;
  for(let i=1;i<=al;i++){
    for(let j=1;j<=bl;j++){
      const cost = a[i-1]===b[j-1]?0:1;
      dp[i][j] = Math.min(dp[i-1][j]+1, dp[i][j-1]+1, dp[i-1][j-1]+cost);
    }
  }
  return dp[al][bl];
}

// flexible matching with synonyms and fuzzy tolerance
function checkFlag(userText){
  if(!userText) return null;
  const email = emails[currentIndex];
  const user = userText.trim().toLowerCase();
  for (const f of email.flags){
    if (matched.includes(f.label)) continue;
    // direct / substring matches
    if (f.label.toLowerCase() === user) return f;
    if (f.label.toLowerCase().includes(user) || user.includes(f.label.toLowerCase())) return f;
    // tokens
    for (const token of f.matches){
      const t = token.toLowerCase();
      if (t.includes(user) || user.includes(t)) return f;
      // fuzzy tolerance: if words are close (distance <=2 and length>3)
      if (user.length > 2 && Math.min(levenshtein(user,t), levenshtein(t,user)) <= 2) return f;
      // per-word matching (e.g., user "link" vs token "suspicious link")
      const tWords = t.split(/\W+/);
      if (tWords.some(w => levenshtein(w,user) <= 1)) return f;
    }
  }
  return null;
}

function addChip(text, ok=true){
  const chip = document.createElement("div");
  chip.className = "chip";
  chip.textContent = text;
  chip.style.opacity = ok ? "1" : "0.6";
  elChips.appendChild(chip);
}

// ---------- gameplay ----------
function onAddFlag(){
  const txt = elFlagInput.value.trim();
  if(!txt) return;
  const found = checkFlag(txt);
  if(found){
    matched.push(found.label);
    addChip(found.label);
    const exampleToken = found.matches[0] || found.label;
    highlightPhrase(exampleToken);
    elMessage.textContent = `✅ Matched: ${found.label}`;
    elMessage.style.color = "#9ef0b4";
    score += 10 + Math.max(0, (5 - level)); // more points early
    elScore.textContent = score;
    elFlagInput.value = "";
    beep(720,0.07,'triangle');
    if(matched.length === emails[currentIndex].flags.length){
      roundSuccess();
    }
  } else {
    addChip(txt, false);
    elMessage.textContent = `❌ Not recognized as a red flag`;
    elMessage.style.color = "#ff9b9b";
    score = Math.max(0, score - 3);
    elScore.textContent = score;
    elFlagInput.value = "";
    beep(220,0.09,'sine');
  }
}

function roundSuccess(){
  elMessage.textContent = "🟢 Blocked! You identified all red flags.";
  elMessage.style.color = "#9ef0b4";
  showExplanation(true);
  score += 20 + level*2;
  elScore.textContent = score;
  level++;
  elLevel.textContent = level;
  stopTimer();
  elNextBtn.classList.remove("hidden");
  elBody.style.border = "1px solid rgba(0,255,136,0.12)";
  beep(880, 0.12, 'sine');
}

function roundFailure(){
  elMessage.textContent = "🔴 Breached! Hackers exploited the email.";
  elMessage.style.color = "#ff9b9b";
  lives--;
  elLives.textContent = lives;
  showExplanation(false);
  stopTimer();
  elNextBtn.classList.remove("hidden");
  elBody.style.border = "1px solid rgba(255,80,80,0.12)";
  beep(120, 0.18, 'sawtooth');
  if(lives <= 0) gameOver();
}

function showExplanation(success){
  const e = emails[currentIndex];
  elExplainList.innerHTML = "";
  e.explain.forEach(s=>{
    const li = document.createElement("li");
    li.textContent = s;
    elExplainList.appendChild(li);
  });
  elExplain.classList.remove("hidden");
  if(!success){
    score = Math.max(0, score - 5);
    elScore.textContent = score;
  }
}

// timer & visual bar
function updateTimerBar(){
  const e = emails[currentIndex];
  const scaled = Math.max(0, timeLeft) / Math.max(1, Math.max(8, baseTime - (level-1)*3));
  elTimerBar.style.width = (scaled*100) + "%";
}

function startTimer(){
  stopTimer();
  elTimer.textContent = timeLeft;
  updateTimerBar();
  timerInterval = setInterval(()=>{
    timeLeft--;
    elTimer.textContent = timeLeft;
    updateTimerBar();
    if(timeLeft <= 0){
      roundFailure();
    }
  }, 1000);
}

function stopTimer(){
  if(timerInterval) clearInterval(timerInterval);
  timerInterval = null;
}

// ---------- hint (increasing cost by level) ----------
function useHint(){
  const e = emails[currentIndex];
  const next = e.flags.find(f=>!matched.includes(f.label));
  if(!next) return;
  const cost = Math.min(15, 5 + level*2);
  score = Math.max(0, score - cost);
  elScore.textContent = score;
  usedHints++;
  addChip("HINT: " + next.label);
  elMessage.textContent = `Hint used: "${next.label}" (-${cost} points)`;
  elMessage.style.color = "#ffd78f";
  highlightPhrase(next.matches[0] || next.label);
  beep(520, 0.06, 'triangle');
}

// ---------- next/restart/start handlers ----------
function startGame(){
  score=0; lives=3; level=1; usedHints=0;
  elScore.textContent = score; elLives.textContent = lives; elLevel.textContent = level;
  emails = shuffleArray(generateEmails());
  currentIndex = 0;
  loadEmail(currentIndex);
  startTimer();
  elStartBtn.classList.add("hidden");
  elRestartBtn.classList.remove("hidden");
  updateLeaderboardUI();
}

function nextEmail(){
  elNextBtn.classList.add("hidden");
  elBody.style.border = "none";
  currentIndex = (currentIndex + 1) % emails.length;
  loadEmail(currentIndex);
  startTimer();
}

function restartGame(){
  stopTimer();
  score = 0; lives = 3; level = 1; usedHints = 0;
  elScore.textContent = score; elLives.textContent = lives; elLevel.textContent = level;
  currentIndex = 0;
  loadEmail(currentIndex);
  startTimer();
  elNextBtn.classList.add("hidden");
}

function gameOver(){
  stopTimer();
  elMessage.textContent = "💀 Game Over — you ran out of lives. Enter initials to save score.";
  elMessage.style.color = "#ff9b9b";
  // prompt leaderboard save
  setTimeout(()=>{
    const initials = prompt("Game over! Enter your initials to save top score (3 chars):","AAA");
    if(initials){
      saveScore(initials.substring(0,3).toUpperCase(), score);
      updateLeaderboardUI();
    }
  }, 250);
  elStartBtn.classList.remove("hidden");
  elRestartBtn.classList.remove("hidden");
  elNextBtn.classList.add("hidden");
}

// ---------- leaderboard (localStorage) ----------
function getLeaderboard(){
  const raw = localStorage.getItem("phish_leaderboard");
  try { return raw ? JSON.parse(raw) : []; } catch(e){ return []; }
}
function saveScore(name, pts){
  const board = getLeaderboard();
  board.push({name, pts, date: new Date().toISOString()});
  board.sort((a,b)=>b.pts - a.pts);
  const top = board.slice(0,10);
  localStorage.setItem("phish_leaderboard", JSON.stringify(top));
}
function updateLeaderboardUI(){
  const board = getLeaderboard();
  leaderList.innerHTML = "";
  if(board.length===0){ leaderList.innerHTML = "<li>No top scores yet</li>"; return; }
  board.forEach(item=>{
    const li = document.createElement("li");
    li.textContent = `${item.name} — ${item.pts} pts`;
    leaderList.appendChild(li);
  });
}

// ---------- bindings ----------
elAddBtn.addEventListener("click", onAddFlag);
elFlagInput.addEventListener("keydown",(e)=>{ if(e.key==="Enter") onAddFlag(); });
elStartBtn.addEventListener("click", startGame);
elNextBtn.addEventListener("click", nextEmail);
elRestartBtn.addEventListener("click", restartGame);
elHintBtn.addEventListener("click", useHint);

// initial UI
elScore.textContent = score;
elLives.textContent = lives;
elLevel.textContent = level;
elTimer.textContent = timeLeft;
loadEmail(currentIndex);
updateLeaderboardUI();
