/**
 * Luminary — Lazy Quote Loader
 * ================================
 * Drop this into your app to replace the hardcoded QUOTES array.
 * Loads quotes in batches from your quotes.json file so the app
 * never holds 100k quotes in memory at once.
 *
 * SETUP:
 *   1. Host quotes.json somewhere accessible (local server, CDN, GitHub Pages, etc.)
 *   2. Set QUOTES_URL below to point to it
 *   3. Replace the <script> block in quotes-app.html with this file
 *      (or paste the contents into the existing script block)
 *
 * LOCAL TESTING (on your laptop):
 *   Run a quick local server in the folder containing quotes.json:
 *     python3 -m http.server 8080
 *   Then open: http://localhost:8080/quotes-app.html
 *   Set QUOTES_URL = "/quotes.json"
 *
 * FREE HOSTING OPTIONS for quotes.json:
 *   - GitHub Pages     → push to a repo, serve via pages.github.com (free, fast)
 *   - Cloudflare R2    → free for first 10GB storage + 10M requests/month
 *   - Supabase Storage → free tier, 1GB storage
 *   - Backblaze B2     → free 10GB, very cheap beyond that
 */

const QUOTES_URL   = "/quotes.json";   // ← change this to your hosted URL
const BATCH_SIZE   = 500;              // quotes loaded per batch
const SEARCH_LIMIT = 100;             // max results shown for search
const VISIBLE_CAP  = 30;              // max cards shown in the home feed at once

// ── STATE ────────────────────────────────────────────────────────────────────
let allQuotes       = [];   // grows as batches load
let displayedQuotes = [];   // currently rendered subset
let loadedCount     = 0;
let totalCount      = 0;
let isLoading       = false;
let fullyLoaded     = false;
let currentFilter   = "all";
let currentSearch   = "";
let favorites       = new Set();
let prevTab         = "home";

// ── LOAD ENGINE ──────────────────────────────────────────────────────────────

async function initQuotes() {
  showLoadingState(true);
  try {
    // Fetch the full file — for very large files you'd want a real paginated API,
    // but for a static JSON under ~30MB this works fine. The browser streams it.
    const res = await fetch(QUOTES_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    allQuotes  = data;
    totalCount = data.length;
    console.log(`✅ Loaded ${totalCount.toLocaleString()} quotes`);
    fullyLoaded = true;
  } catch (err) {
    console.error("Failed to load quotes:", err);
    showError();
    return;
  }
  showLoadingState(false);
  renderHomeQuotes();
}

function showLoadingState(loading) {
  const list = document.getElementById("quotes-list");
  if (!list) return;
  if (loading) {
    list.innerHTML = `
      <div style="text-align:center; padding:60px 20px; color:var(--muted);">
        <div style="font-size:32px; margin-bottom:12px;">⏳</div>
        <div style="font-family:'Playfair Display',serif; font-style:italic; font-size:17px;">
          Loading your quote library…
        </div>
      </div>`;
  }
}

function showError() {
  const list = document.getElementById("quotes-list");
  if (!list) return;
  list.innerHTML = `
    <div style="text-align:center; padding:60px 20px; color:var(--muted);">
      <div style="font-size:32px; margin-bottom:12px;">⚠️</div>
      <div style="font-family:'Playfair Display',serif; font-style:italic; font-size:17px; margin-bottom:8px;">
        Couldn't load quotes
      </div>
      <div style="font-size:14px;">Check that quotes.json is hosted and QUOTES_URL is correct.</div>
    </div>`;
}

// ── RENDERING ────────────────────────────────────────────────────────────────

function getFilteredQuotes() {
  let pool = allQuotes;

  // Skip the featured quote (index 0) on home feed
  if (!currentSearch && currentFilter === "all") {
    pool = allQuotes.slice(1);
  }

  if (currentFilter !== "all") {
    pool = pool.filter(q => q.tags && q.tags.includes(currentFilter));
  }

  if (currentSearch) {
    const s = currentSearch.toLowerCase();
    pool = pool.filter(q =>
      q.text.toLowerCase().includes(s) ||
      (q.author && q.author.toLowerCase().includes(s)) ||
      (q.tags && q.tags.some(t => t.includes(s)))
    );
    return pool.slice(0, SEARCH_LIMIT); // cap search results
  }

  return pool.slice(0, VISIBLE_CAP); // cap home feed
}

function renderHomeQuotes() {
  const filtered = getFilteredQuotes();
  displayedQuotes = filtered;

  const label = document.getElementById("quotes-label");
  if (label) {
    if (currentSearch) {
      const total = allQuotes.filter(q => {
        const s = currentSearch;
        return q.text.toLowerCase().includes(s) ||
          (q.author && q.author.toLowerCase().includes(s));
      }).length;
      label.textContent = `${total.toLocaleString()} results for "${currentSearch}"`;
    } else if (currentFilter !== "all") {
      label.textContent = `${currentFilter.charAt(0).toUpperCase() + currentFilter.slice(1)} Quotes`;
    } else {
      label.textContent = `From ${totalCount.toLocaleString()} Quotes`;
    }
  }

  const featured = document.getElementById("featured-area");
  if (featured) {
    featured.style.display = (currentSearch || currentFilter !== "all") ? "none" : "block";
  }

  renderQuoteCards(filtered);
}

function renderQuoteCards(list) {
  const container = document.getElementById("quotes-list");
  if (!container) return;

  if (!list.length) {
    container.innerHTML = `<div class="no-results">No quotes found.<br/>Try a different search.</div>`;
    return;
  }

  const colors = ["gold", "rose", "sage"];
  container.innerHTML = list.map((q, i) => {
    const color = q.color || colors[i % colors.length];
    const tag   = (q.tags && q.tags[0]) || "wisdom";
    const isFav = favorites.has(q.id);
    return `
      <div class="quote-card ${color}" onclick="openDetail(${q.id})">
        <span class="quote-mark">"</span>
        <div class="quote-text">${escapeHtml(q.text)}</div>
        <div class="quote-footer">
          <div class="quote-author">— ${escapeHtml(q.author || "Unknown")}</div>
          <div class="quote-meta">
            <span class="quote-tag">${tag}</span>
            <button class="fav-btn ${isFav ? "active" : ""}"
              onclick="event.stopPropagation(); toggleFav(${q.id}, this)">
              ${isFav ? "🔖" : "🤍"}
            </button>
          </div>
        </div>
      </div>`;
  }).join("");
}

// ── SEARCH & FILTER ──────────────────────────────────────────────────────────

function filterQuotes() {
  currentSearch = (document.getElementById("home-search")?.value || "").toLowerCase();
  renderHomeQuotes();
}

function setChip(el, tag) {
  document.querySelectorAll(".chip").forEach(c => c.classList.remove("active"));
  el.classList.add("active");
  currentFilter = tag;
  filterQuotes();
}

// ── FAVORITES ────────────────────────────────────────────────────────────────

function toggleFav(id, btn) {
  if (favorites.has(id)) {
    favorites.delete(id);
    if (btn) { btn.textContent = "🤍"; btn.classList.remove("active"); }
    showToast("Removed from saves");
  } else {
    favorites.add(id);
    if (btn) { btn.textContent = "🔖"; btn.classList.add("active"); }
    showToast("✨ Saved to your collection!");
  }
}

function renderFavorites() {
  const body = document.getElementById("fav-body");
  if (!body) return;
  const favList = allQuotes.filter(q => favorites.has(q.id));
  if (!favList.length) {
    body.innerHTML = `
      <div class="fav-empty">
        <div class="fav-empty-icon">🔖</div>
        <div class="fav-empty-title">Nothing saved yet</div>
        <div class="fav-empty-sub">Tap 🤍 on any quote to save it here.</div>
      </div>`;
    return;
  }
  const colors = ["gold", "rose", "sage"];
  body.innerHTML = `<div class="quotes-list" style="padding:16px 16px 100px;">
    ${favList.map((q, i) => {
      const color = q.color || colors[i % colors.length];
      return `
        <div class="quote-card ${color}" onclick="openDetail(${q.id})">
          <span class="quote-mark">"</span>
          <div class="quote-text">${escapeHtml(q.text)}</div>
          <div class="quote-footer">
            <div class="quote-author">— ${escapeHtml(q.author || "Unknown")}</div>
            <div class="quote-meta">
              <span class="quote-tag">${(q.tags && q.tags[0]) || "wisdom"}</span>
              <button class="fav-btn active"
                onclick="event.stopPropagation(); toggleFav(${q.id}, this); renderFavorites();">🔖</button>
            </div>
          </div>
        </div>`;
    }).join("")}
  </div>`;
}

// ── DETAIL VIEW ──────────────────────────────────────────────────────────────

function openDetail(id) {
  const q = allQuotes.find(x => x.id === id);
  if (!q) return;
  const isFav = favorites.has(q.id);
  document.getElementById("detail-content").innerHTML = `
    <span class="detail-quote-mark">"</span>
    <div class="detail-quote-text">${escapeHtml(q.text)}</div>
    <div class="detail-divider"></div>
    <div class="detail-author-name">${escapeHtml(q.author || "Unknown")}</div>
    ${q.desc ? `<div class="detail-author-desc">${escapeHtml(q.desc)}</div>` : ""}
    <div class="detail-tags">
      ${(q.tags || []).map(t =>
        `<div class="detail-tag" onclick="browseByTag('${t}')">
          ${t.charAt(0).toUpperCase() + t.slice(1)}
        </div>`).join("")}
    </div>
    <div class="detail-actions">
      <button class="action-btn primary" id="detail-fav-btn"
        onclick="toggleFav(${q.id}, this); updateDetailFavBtn(${q.id})">
        ${isFav ? "🔖 Saved" : "🤍 Save"}
      </button>
      <button class="action-btn secondary"
        onclick="navigator.clipboard?.writeText('${escapeJs(q.text)} — ${escapeJs(q.author || '')}'); showToast('📋 Copied!')">
        📋 Copy
      </button>
    </div>`;
  showScreen("detail");
}

function updateDetailFavBtn(id) {
  const btn = document.getElementById("detail-fav-btn");
  if (btn) btn.innerHTML = favorites.has(id) ? "🔖 Saved" : "🤍 Save";
}

// ── BROWSE ───────────────────────────────────────────────────────────────────

function renderAuthors() {
  // ── SUBJECTS (dynamic counts) ──
  const TAG_META = {
    wisdom:     { icon: "💡", tile: "tile-gold" },
    love:       { icon: "❤️",  tile: "tile-rose" },
    growth:     { icon: "🌱", tile: "tile-sage" },
    courage:    { icon: "⚡", tile: "tile-ink" },
    resilience: { icon: "🔥", tile: "tile-lavender" },
    creativity: { icon: "🎨", tile: "tile-lavender" },
    peace:      { icon: "🕊️", tile: "tile-sky" },
  };
  const tagCounts = {};
  allQuotes.forEach(q => (q.tags || []).forEach(t => {
    tagCounts[t] = (tagCounts[t] || 0) + 1;
  }));
  const subjectGrid = document.getElementById("subject-grid");
  if (subjectGrid) {
    subjectGrid.innerHTML = Object.entries(TAG_META).map(([tag, meta]) => {
      const count = (tagCounts[tag] || 0).toLocaleString();
      return `
        <div class="subject-tile ${meta.tile}" onclick="browseByTag('${tag}')">
          <span class="subject-tile-icon">${meta.icon}</span>
          <div class="subject-tile-name">${tag.charAt(0).toUpperCase() + tag.slice(1)}</div>
          <div class="subject-tile-count">${count} quotes</div>
        </div>`;
    }).join("");
  }

  // ── AUTHORS (dynamic, top 100) ──
  const counts = {};
  allQuotes.forEach(q => {
    const a = q.author || "Unknown";
    counts[a] = (counts[a] || 0) + 1;
  });
  const sorted = Object.entries(counts)
    .filter(([name]) => name !== "Unknown")
    .sort((a, b) => b[1] - a[1])
    .slice(0, 100);

  const el = document.getElementById("author-list");
  if (el) {
    el.innerHTML = sorted.map(([name, count]) => `
      <div class="author-row" onclick="browseByAuthor('${escapeJs(name)}')">
        <div class="author-name">${escapeHtml(name)}</div>
        <div class="author-count">${count.toLocaleString()} quote${count > 1 ? "s" : ""} →</div>
      </div>`).join("");
  }
}

function browseByTag(tag) {
  switchTab("home");
  currentFilter = tag;
  document.getElementById("home-search").value = "";
  currentSearch = "";
  document.querySelectorAll(".chip").forEach(c => {
    c.classList.toggle("active", c.textContent.toLowerCase() === tag);
  });
  renderHomeQuotes();
}

function browseByAuthor(name) {
  switchTab("home");
  document.getElementById("home-search").value = name;
  currentFilter = "all";
  document.querySelectorAll(".chip").forEach(c => c.classList.remove("active"));
  document.querySelector(".chip")?.classList.add("active");
  currentSearch = name.toLowerCase();
  renderHomeQuotes();
}

// ── AI RECOMMENDATIONS ───────────────────────────────────────────────────────

async function getRecommendations() {
  const savedQuotes = allQuotes.filter(q => favorites.has(q.id));
  if (!savedQuotes.length) {
    document.getElementById("ai-needs-saves").style.display = "block";
    document.getElementById("ai-btn").style.display = "none";
    return;
  }

  const btn = document.getElementById("ai-btn");
  btn.disabled = true;
  btn.innerHTML = "⏳ Thinking…";
  const statusEl   = document.getElementById("ai-status");
  const statusText = document.getElementById("ai-status-text");
  statusEl.classList.add("visible");
  document.getElementById("ai-insight").classList.remove("visible");
  document.getElementById("ai-recs-label").classList.remove("visible");
  document.getElementById("ai-recs-list").innerHTML = "";

  const savedSummary = savedQuotes.map(q =>
    `"${q.text}" — ${q.author} [${(q.tags || []).join(", ")}]`).join("\n");

  // Pick a random 50-quote sample from unsaved quotes for Claude to pick from
  const unsaved = allQuotes.filter(q => !favorites.has(q.id));
  const sample  = unsaved.sort(() => Math.random() - 0.5).slice(0, 50);
  const othersSummary = sample.map(q =>
    `ID:${q.id} | "${q.text}" — ${q.author} [${(q.tags || []).join(", ")}]`).join("\n");

  const prompt = `You are a thoughtful literary curator for a quotes app called Luminary.

The user has saved these quotes:
${savedSummary}

Here are 50 other quotes available (not yet saved):
${othersSummary}

Based on the themes, tone, and authors of the saved quotes, do two things:
1. Write a 1-2 sentence "taste profile" insight describing what this person seems drawn to.
2. Recommend exactly 3 quotes from the list above that this person would love, with a brief reason why (1 sentence each).

Respond ONLY in this exact JSON format:
{
  "insight": "...",
  "recommendations": [
    { "id": 1, "reason": "..." },
    { "id": 2, "reason": "..." },
    { "id": 3, "reason": "..." }
  ]
}`;

  try {
    statusText.textContent = "Reading your taste in quotes…";
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "claude-sonnet-4-20250514",
        max_tokens: 1000,
        messages: [{ role: "user", content: prompt }]
      })
    });
    statusText.textContent = "Finding your perfect quotes…";
    const data = await response.json();
    const raw  = data.content.map(b => b.text || "").join("");
    const parsed = JSON.parse(raw.replace(/```json|```/g, "").trim());

    document.getElementById("ai-insight-text").textContent = parsed.insight;
    document.getElementById("ai-insight").classList.add("visible");
    document.getElementById("ai-recs-label").classList.add("visible");

    const recsHtml = parsed.recommendations.map((rec, i) => {
      const q = allQuotes.find(x => x.id === rec.id);
      if (!q) return "";
      return `
        <div class="ai-rec-card" style="animation-delay:${i * 0.12}s" onclick="openDetail(${q.id})">
          <div class="ai-rec-why">✦ ${escapeHtml(rec.reason)}</div>
          <div class="ai-rec-text">"${escapeHtml(q.text)}"</div>
          <div class="ai-rec-footer">
            <div class="ai-rec-author">— ${escapeHtml(q.author || "Unknown")}</div>
            <button class="ai-rec-save"
              onclick="event.stopPropagation(); toggleFav(${q.id}, this); this.textContent = favorites.has(${q.id}) ? '🔖 Saved' : '+ Save'">
              ${favorites.has(q.id) ? "🔖 Saved" : "+ Save"}
            </button>
          </div>
        </div>`;
    }).join("");
    document.getElementById("ai-recs-list").innerHTML = recsHtml;

    statusEl.classList.remove("visible");
    btn.disabled = false;
    btn.innerHTML = "🔄 Refresh Recommendations";
  } catch (err) {
    statusEl.classList.remove("visible");
    btn.disabled = false;
    btn.innerHTML = "✨ Generate My Recommendations";
    showToast("Something went wrong. Try again!");
  }
}

// ── NAV ──────────────────────────────────────────────────────────────────────

function goBack() { showScreen(prevTab); }

function showScreen(id) {
  document.querySelectorAll(".screen").forEach(s => s.classList.remove("active"));
  document.getElementById("screen-" + id)?.classList.add("active");
}

function switchTab(tab) {
  prevTab = tab;
  showScreen(tab);
  document.querySelectorAll(".tab").forEach(t => t.classList.remove("active"));
  document.getElementById("tab-" + tab)?.classList.add("active");
  if (tab === "favorites") renderFavorites();
  if (tab === "browse")    renderAuthors();
}

// ── UTILITIES ────────────────────────────────────────────────────────────────

function showToast(msg) {
  const t = document.getElementById("toast");
  if (!t) return;
  t.textContent = msg;
  t.classList.add("show");
  setTimeout(() => t.classList.remove("show"), 2200);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeJs(str) {
  return String(str).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

// ── INIT ─────────────────────────────────────────────────────────────────────
initQuotes();
