const state = { ready: false, offset: 0, loading: false, hasMore: true, total: 0, batch: 75, thumbnailSize: 280, selectedPostIds: new Set(), selectionAnchorId: null, previewActionRunning: false, tab: location.pathname.startsWith("/viewer/") ? "viewer" : "preview", viewerReturnTab: "preview", viewerPostId: null, viewerFilenameFilter: false, viewerHistory: [], viewerHistoryIndex: -1, viewerHistoryLimit: 12, nextAfterStatusChange: true, fetchPresets: new Map(), fetchPresetPayload: {}, scheduledPresetName: "", historyFinishedAt: null, tagSuggestions: [], tagSuggestionIndex: -1, tagSuggestionTimer: null, tagSuggestionRequest: 0, slideshowRunning: false, slideshowLoading: false, slideshowTimer: null, slideshowHistory: [], slideshowHistoryIndex: -1, slideshowSignature: "", slideshowInfoVisible: false, importCandidates: [], importSignature: "" };
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const esc = (value) => String(value ?? "").replace(/[&<>'"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;","'":"&#39;",'"':"&quot;"}[c]));
const PREVIEW_STATUSES = ["new", "potential", "rejected", "already_known", "saved"];
const PREVIEW_RATINGS = ["g", "s", "q", "e"];

async function api(url, options = {}) {
  const response = await fetch(url, { headers: {"Content-Type":"application/json", ...(options.headers || {})}, ...options });
  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`;
    try {
      const detail = (await response.json()).detail;
      if (typeof detail === "string") message = detail;
      else if (Array.isArray(detail)) {
        message = detail.map(item => {
          if (typeof item === "string") return item;
          const location = Array.isArray(item?.loc) ? item.loc.filter(part => part !== "body").join(".") : "";
          return [location, item?.msg || JSON.stringify(item)].filter(Boolean).join(": ");
        }).join("; ");
      } else if (detail && typeof detail === "object") message = detail.message || JSON.stringify(detail);
    } catch (_) {}
    throw new Error(message);
  }
  return response.status === 204 ? null : response.json();
}

function toast(message) {
  const node = $("#toast");
  node.textContent = message;
  node.classList.remove("hidden");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => node.classList.add("hidden"), 3200);
}

function queryState() {
  return {
    status: previewStatusFilterValue(),
    rating: previewRatingFilterValue(),
    search: $("#preview-search").value.trim(),
    sort: $("#preview-sort").value,
  };
}

function previewRatingInputs() {
  return $$('[data-preview-rating]');
}

function previewRatingFilterValue() {
  const ratings = previewRatingInputs().filter(input => input.checked).map(input => input.value);
  if (!ratings.length) return "none";
  if (ratings.length === PREVIEW_RATINGS.length) return "all";
  return ratings.join(",");
}

function setPreviewRatings(value) {
  let ratings = new Set(String(value || "all").split(",").filter(Boolean));
  if (ratings.has("all")) ratings = new Set(PREVIEW_RATINGS);
  if (ratings.has("none")) ratings.clear();
  previewRatingInputs().forEach(input => { input.checked = ratings.has(input.value); });
  $("#preview-rating-all").checked = ratings.size === PREVIEW_RATINGS.length;
}

function previewStatusInputs() {
  return $$('[data-preview-status]');
}

function selectedPreviewStatuses() {
  return previewStatusInputs().filter(input => input.checked).map(input => input.value);
}

function previewStatusFilterValue() {
  const statuses = selectedPreviewStatuses();
  if (!statuses.length) return "none";
  if (statuses.length === PREVIEW_STATUSES.length) return "all";
  return statuses.join(",");
}

function setPreviewStatuses(value) {
  let statuses = new Set(String(value || "worklist").split(",").filter(Boolean));
  if (statuses.has("all")) statuses = new Set(PREVIEW_STATUSES);
  if (statuses.has("worklist")) {
    statuses.delete("worklist");
    statuses.add("new");
    statuses.add("potential");
  }
  if (statuses.has("none")) statuses.clear();
  previewStatusInputs().forEach(input => { input.checked = statuses.has(input.value); });
  $("#preview-status-all").checked = statuses.size === PREVIEW_STATUSES.length;
}

function queryString(extra = {}) {
  return new URLSearchParams({...queryState(), ...extra}).toString();
}

function currentSearchTokenBounds() {
  const input = $("#preview-search");
  const text = input.value;
  const cursor = input.selectionStart ?? text.length;
  const leftMatch = text.slice(0, cursor).match(/([^\s()]+)$/);
  if (!leftMatch) return {start: cursor, end: cursor, prefix: "", token: ""};
  const start = cursor - leftMatch[1].length;
  const rightMatch = text.slice(cursor).match(/^[^\s()]*/);
  const end = cursor + (rightMatch?.[0].length || 0);
  const rawToken = text.slice(start, end);
  const prefix = rawToken.startsWith("-") ? "-" : "";
  return {start, end, prefix, token: rawToken.slice(prefix.length)};
}

function closeTagSuggestions() {
  state.tagSuggestions = [];
  state.tagSuggestionIndex = -1;
  const popup = $("#preview-tag-suggestions");
  popup.classList.add("hidden");
  popup.replaceChildren();
  $("#preview-search").setAttribute("aria-expanded", "false");
}

function setActiveTagSuggestion(index) {
  if (!state.tagSuggestions.length) return;
  state.tagSuggestionIndex = (index + state.tagSuggestions.length) % state.tagSuggestions.length;
  $$("#preview-tag-suggestions .tag-suggestion").forEach((button, buttonIndex) => {
    const active = buttonIndex === state.tagSuggestionIndex;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", active ? "true" : "false");
    if (active) button.scrollIntoView({block: "nearest"});
  });
}

function insertTagSuggestion(tag) {
  const input = $("#preview-search");
  const {start, end, prefix} = currentSearchTokenBounds();
  const before = input.value.slice(0, start);
  const after = input.value.slice(end).replace(/^\s+/, "");
  input.value = `${before}${prefix}${tag}${after ? ` ${after}` : " "}`;
  const cursor = before.length + prefix.length + tag.length + 1;
  input.setSelectionRange(cursor, cursor);
  input.focus();
  closeTagSuggestions();
}

function renderTagSuggestions(items) {
  state.tagSuggestions = [...new Set(items || [])];
  state.tagSuggestionIndex = state.tagSuggestions.length ? 0 : -1;
  const popup = $("#preview-tag-suggestions");
  if (!state.tagSuggestions.length) {
    closeTagSuggestions();
    return;
  }
  popup.innerHTML = state.tagSuggestions.map((tag, index) => `<button type="button" class="tag-suggestion ${index === 0 ? "active" : ""}" role="option" aria-selected="${index === 0 ? "true" : "false"}" data-tag-suggestion="${esc(tag)}">${esc(tag)}</button>`).join("");
  popup.classList.remove("hidden");
  $("#preview-search").setAttribute("aria-expanded", "true");
}

async function loadTagSuggestions(token, requestId) {
  try {
    const data = await api(`/api/tags/suggestions?${new URLSearchParams({query: token, limit: 40})}`);
    if (requestId !== state.tagSuggestionRequest || currentSearchTokenBounds().token.toLowerCase() !== token.toLowerCase()) return;
    renderTagSuggestions(data.items);
  } catch (_) {
    if (requestId === state.tagSuggestionRequest) closeTagSuggestions();
  }
}

function scheduleTagSuggestions() {
  clearTimeout(state.tagSuggestionTimer);
  const token = currentSearchTokenBounds().token.trim();
  if (token.length < 2 || /^(saved|changed|published):/i.test(token)) {
    state.tagSuggestionRequest += 1;
    closeTagSuggestions();
    return;
  }
  const requestId = ++state.tagSuggestionRequest;
  state.tagSuggestionTimer = setTimeout(() => loadTagSuggestions(token, requestId), 220);
}

function signedScore(value) {
  const score = Number(value || 0);
  return `${score >= 0 ? "+" : ""}${score.toFixed(1)}`;
}

function applyPreviewThumbnailSize(size) {
  state.thumbnailSize = Math.max(120, Math.min(600, Number(size) || 280));
  document.documentElement.style.setProperty("--preview-thumbnail-size", `${state.thumbnailSize}px`);
  $("#preview-thumbnail-size").value = state.thumbnailSize;
}

async function savePreviewSettings() {
  state.batch = Math.max(50, Math.min(200, Number($("#preview-batch").value) || 75));
  applyPreviewThumbnailSize($("#preview-thumbnail-size").value);
  const saved = await api("/api/preview/settings", {
    method: "PUT",
    body: JSON.stringify({
      batch_size: state.batch,
      thumbnail_size: state.thumbnailSize,
      ...queryState(),
    }),
  });
  state.batch = saved.batch_size;
  $("#preview-batch").value = saved.batch_size;
  applyPreviewThumbnailSize(saved.thumbnail_size);
}

function resetViewerHistory() {
  state.viewerHistory = [];
  state.viewerHistoryIndex = -1;
}

function recordViewerHistory(postId, mode) {
  const id = Number(postId);
  if (mode === "back" && state.viewerHistory[state.viewerHistoryIndex - 1] === id) {
    state.viewerHistoryIndex -= 1;
    return;
  }
  if (mode === "forward" && state.viewerHistory[state.viewerHistoryIndex + 1] === id) {
    state.viewerHistoryIndex += 1;
    return;
  }
  if (mode === "select") {
    const existingIndex = state.viewerHistory.lastIndexOf(id);
    if (existingIndex >= 0) {
      state.viewerHistoryIndex = existingIndex;
      return;
    }
  }
  if (state.viewerHistory[state.viewerHistoryIndex] === id) return;
  state.viewerHistory = state.viewerHistory.slice(0, state.viewerHistoryIndex + 1);
  state.viewerHistory.push(id);
  if (state.viewerHistory.length > state.viewerHistoryLimit) {
    state.viewerHistory.splice(0, state.viewerHistory.length - state.viewerHistoryLimit);
  }
  state.viewerHistoryIndex = state.viewerHistory.length - 1;
}

function viewerStripItems(data) {
  const historyStart = Math.max(0, state.viewerHistoryIndex - 3);
  const historyEnd = Math.min(state.viewerHistory.length, state.viewerHistoryIndex + 4);
  const historyIds = state.viewerHistory.slice(historyStart, historyEnd);
  const itemsById = new Map(data.preview_strip.map(item => [Number(item.id), item]));
  const ids = [...historyIds, ...data.preview_strip.map(item => Number(item.id))]
    .filter((id, index, all) => all.indexOf(id) === index);
  return ids.map(id => itemsById.get(id) || {
    id,
    active: id === Number(data.id),
    thumbnail_url: `/api/media/${id}/thumbnail`,
  });
}

function slideshowSettings() {
  return {
    search: $("#slideshow-search").value.trim(),
    interval: Math.max(1, Math.min(3600, Number($("#slideshow-interval").value) || 5)),
    mode: $("#slideshow-mode").value === "random" ? "random" : "sequential",
  };
}

function saveSlideshowSettings() {
  const settings = slideshowSettings();
  $("#slideshow-interval").value = settings.interval;
  localStorage.setItem("danbooru.slideshow", JSON.stringify(settings));
  return settings;
}

function restoreSlideshowSettings() {
  try {
    const settings = JSON.parse(localStorage.getItem("danbooru.slideshow") || "{}");
    $("#slideshow-search").value = String(settings.search || "");
    $("#slideshow-interval").value = Math.max(1, Math.min(3600, Number(settings.interval) || 5));
    $("#slideshow-mode").value = settings.mode === "random" ? "random" : "sequential";
  } catch (_) {}
}

function updateSlideshowButtons() {
  $("#slideshow-start").disabled = state.slideshowRunning;
  $("#slideshow-pause").disabled = !state.slideshowRunning;
  $("#slideshow-previous").disabled = state.slideshowHistoryIndex <= 0;
  $("#slideshow-next").disabled = state.slideshowLoading;
}

function renderSlideshowEntry(entry) {
  const {item, total} = entry;
  const image = $("#slideshow-image");
  const empty = $("#slideshow-empty");
  if (!item) {
    image.classList.add("hidden");
    image.removeAttribute("src");
    empty.textContent = "Keine passenden Posts gefunden";
    empty.classList.remove("hidden");
    $("#slideshow-meta").classList.add("hidden");
    $("#slideshow-original").classList.add("hidden");
    $("#slideshow-original").removeAttribute("href");
    $("#slideshow-open-viewer").disabled = true;
    $("#slideshow-info").disabled = true;
    $("#slideshow-count").textContent = "0 Treffer";
    return;
  }
  empty.classList.add("hidden");
  image.classList.remove("hidden");
  image.alt = `Post ${item.id}`;
  image.dataset.fallback = item.thumbnail_url;
  image.src = item.image_url;
  $("#slideshow-original").href = item.original_post_url;
  $("#slideshow-original").classList.remove("hidden");
  $("#slideshow-open-viewer").disabled = false;
  $("#slideshow-info").disabled = false;
  $("#slideshow-count").textContent = `${Number(total).toLocaleString()} Treffer · Post #${item.id}`;
  const localPath = item.local_file_path || "Keine lokale Datei";
  $("#slideshow-meta").innerHTML = `<strong>#${item.id}</strong><span>${esc(item.status || "")}</span><span>Rating ${esc(item.rating || "-")}</span><span>Score ${item.score ?? 0}</span><span>${item.image_width || 0} x ${item.image_height || 0}</span><span class="slideshow-file-path" title="${esc(localPath)}">Datei: ${esc(localPath)}</span><div class="slideshow-tags">${renderGroupedTags(item)}</div>`;
  $("#slideshow-meta").classList.toggle("hidden", !state.slideshowInfoVisible);
  $("#slideshow-info").textContent = state.slideshowInfoVisible ? "Infos ausblenden" : "Infos";
}

function toggleSlideshowInfo() {
  state.slideshowInfoVisible = !state.slideshowInfoVisible;
  $("#slideshow-meta").classList.toggle("hidden", !state.slideshowInfoVisible);
  $("#slideshow-info").textContent = state.slideshowInfoVisible ? "Infos ausblenden" : "Infos";
}

function openSlideshowPostInViewer() {
  const postId = state.slideshowHistory[state.slideshowHistoryIndex]?.item?.id;
  if (!postId) return;
  pauseSlideshow();
  openViewer(Number(postId));
}

async function toggleSlideshowFullscreen() {
  const view = $("#view-slideshow");
  if (document.fullscreenElement === view) {
    await document.exitFullscreen();
  } else {
    await view.requestFullscreen();
  }
}

function scheduleSlideshow() {
  clearTimeout(state.slideshowTimer);
  if (!state.slideshowRunning) return;
  state.slideshowTimer = setTimeout(async () => {
    await slideshowNext(false);
    scheduleSlideshow();
  }, slideshowSettings().interval * 1000);
}

function pauseSlideshow() {
  state.slideshowRunning = false;
  clearTimeout(state.slideshowTimer);
  updateSlideshowButtons();
}

async function slideshowNext(resetTimer = true, currentOverride = null) {
  if (state.slideshowLoading) return;
  const settings = saveSlideshowSettings();
  const signature = `${settings.mode}\n${settings.search}`;
  if (signature !== state.slideshowSignature) {
    state.slideshowSignature = signature;
    state.slideshowHistory = [];
    state.slideshowHistoryIndex = -1;
  }
  if (state.slideshowHistoryIndex < state.slideshowHistory.length - 1) {
    state.slideshowHistoryIndex += 1;
    renderSlideshowEntry(state.slideshowHistory[state.slideshowHistoryIndex]);
  } else {
    state.slideshowLoading = true;
    updateSlideshowButtons();
    $("#slideshow-empty").textContent = "Lade Bild...";
    if (!state.slideshowHistory.length) $("#slideshow-empty").classList.remove("hidden");
    try {
      const current = currentOverride || state.slideshowHistory[state.slideshowHistoryIndex]?.item?.id;
      const params = new URLSearchParams({search: settings.search, mode: settings.mode});
      if (current) params.set("current_id", current);
      const entry = await api(`/api/slideshow?${params}`);
      if (entry.item) {
        state.slideshowHistory.push(entry);
        if (state.slideshowHistory.length > 200) state.slideshowHistory.shift();
        state.slideshowHistoryIndex = state.slideshowHistory.length - 1;
      }
      renderSlideshowEntry(entry);
      if (!entry.item) pauseSlideshow();
    } catch (error) {
      pauseSlideshow();
      if (!state.slideshowHistory.length) $("#slideshow-empty").textContent = error.message;
      toast(error.message);
    } finally {
      state.slideshowLoading = false;
    }
  }
  updateSlideshowButtons();
  if (resetTimer && state.slideshowRunning) scheduleSlideshow();
}

async function rejectSlideshowCurrent() {
  const entry = state.slideshowHistory[state.slideshowHistoryIndex];
  const postId = entry?.item?.id;
  if (!postId || state.slideshowLoading) return;
  state.slideshowLoading = true;
  updateSlideshowButtons();
  try {
    const result = await api(`/api/posts/${postId}/local-file`, {method: "DELETE"});
    state.slideshowHistory.splice(state.slideshowHistoryIndex, 1);
    state.slideshowHistoryIndex -= 1;
    state.slideshowHistory.forEach(item => { item.total = Math.max(0, Number(item.total) - 1); });
    state.slideshowLoading = false;
    await slideshowNext(true, postId);
    toast(result.file_deleted ? `Post #${postId} rejected and local file deleted` : `Post #${postId} rejected`);
  } catch (error) {
    state.slideshowLoading = false;
    updateSlideshowButtons();
    throw error;
  }
}

function slideshowPrevious() {
  if (state.slideshowHistoryIndex <= 0) return;
  state.slideshowHistoryIndex -= 1;
  renderSlideshowEntry(state.slideshowHistory[state.slideshowHistoryIndex]);
  updateSlideshowButtons();
  if (state.slideshowRunning) scheduleSlideshow();
}

async function startSlideshow() {
  const settings = saveSlideshowSettings();
  const filtersChanged = `${settings.mode}\n${settings.search}` !== state.slideshowSignature;
  state.slideshowRunning = true;
  updateSlideshowButtons();
  if (filtersChanged || state.slideshowHistoryIndex < 0) await slideshowNext(false);
  scheduleSlideshow();
}

function showTab(tab) {
  if (location.pathname.startsWith("/viewer/")) history.pushState({}, "", "/");
  state.tab = tab;
  if (tab !== "slideshow") pauseSlideshow();
  if (tab === "preview") resetViewerHistory();
  $("#viewer").classList.add("hidden");
  $("#tabs").classList.remove("hidden");
  $$(".view").forEach(node => node.classList.toggle("hidden", node.id !== `view-${tab}`));
  $$("#tabs button").forEach(button => button.classList.toggle("active", button.dataset.tab === tab));
  if (tab === "preview" && !$("#post-grid").children.length) resetPreview();
  if (tab === "fetch") {
    loadFetchPresets();
    loadFetchHistory();
  }
  if (tab === "tags") loadTags();
  if (tab === "import") loadImportStatus();
  if (tab === "categories") loadCategories();
  if (tab === "config") loadConfig();
  if (tab === "maintenance") loadMaintenance();
}

async function bootstrap() {
  const data = await api("/api/bootstrap");
  $("#version").textContent = `v${data.version}`;
  applySchedule(data.scheduler);
  renderFetch(data.fetch);
  state.nextAfterStatusChange = data.viewer?.next_after_status_change !== false;
  state.batch = data.preview?.batch_size || 75;
  $("#preview-batch").value = state.batch;
  applyPreviewThumbnailSize(data.preview?.thumbnail_size || 280);
  setPreviewStatuses(data.preview?.status || "worklist");
  setPreviewRatings(data.preview?.rating || "all");
  $("#preview-search").value = data.preview?.search || "";
  $("#preview-sort").value = data.preview?.sort || "id_desc";
  restoreSlideshowSettings();
  state.ready = true;
}

async function resetPreview() {
  state.previewGeneration = (state.previewGeneration || 0) + 1;
  state.loading = false;
  resetViewerHistory();
  state.offset = 0;
  state.total = 0;
  state.hasMore = true;
  clearPreviewSelection();
  state.batch = Math.max(50, Math.min(200, Number($("#preview-batch").value) || 75));
  $("#post-grid").replaceChildren();
  $("#preview-score-summary").textContent = "Preselection: calculating...";
  await loadMorePosts();
}

function renderGroupedTags(post) {
  const groups = post.tag_groups || {};
  const labels = {artist: "Artist", character: "Character", copyright: "Copyright", general: "General", meta: "Meta"};
  const rows = Object.entries(labels).filter(([type]) => groups[type]?.length).map(([type, label]) => {
    const tags = groups[type].map(tag => tag.replaceAll("_", " ")).join(", ");
    return `<div class="tag-group tag-group-${type}"><strong>${label}:</strong> ${esc(tags)}</div>`;
  });
  return rows.join("") || esc(post.tags || "No tags");
}

function card(post, includeImage = true) {
  const params = queryString();
  const node = document.createElement("article");
  node.className = `post-card${state.selectedPostIds.has(Number(post.id)) ? " selected" : ""}`;
  node.dataset.postId = post.id;
  node.dataset.status = post.status || "new";
  node.setAttribute("aria-selected", state.selectedPostIds.has(Number(post.id)) ? "true" : "false");
  const preselection = Number(post.recommendation_score || 0);
  const recommendationDetails = [post.recommendation_positive, post.recommendation_negative].filter(Boolean).join(" | ");
  node.innerHTML = `<a href="/viewer/${post.id}?${params}" data-viewer="${post.id}">
    ${includeImage ? `<img class="post-image" src="${post.thumbnail_url}" loading="lazy" decoding="async" alt="Post ${post.id}">` : ""}
    <div class="post-meta">
      <div class="post-title"><span>#${post.id}</span><span class="status">${esc(post.status)}</span></div>
      <div class="post-stats"><span>Score ${post.score ?? 0}</span><span>Fav ${post.fav_count ?? 0}</span><span>${post.stars == null ? "Unrated" : `${post.stars}/10`}</span></div>
      <div class="post-preselection ${preselection < 0 ? "negative" : ""}" title="${esc(recommendationDetails || "No contributing tag scores")}"><strong>Preselection ${signedScore(preselection)}</strong><span>${post.llm_score == null ? "LLM -" : `LLM ${signedScore(post.llm_score)}`}</span></div>
      <div class="post-category" title="${esc(post.category_source === "automatic" ? "Automatically selected from category rules" : "Stored category assignment")}">${esc(post.category || "_unmatched")}${post.category_source === "automatic" ? " (suggested)" : ""} | ${post.image_width || 0} x ${post.image_height || 0}</div>
      <div class="post-tags">${renderGroupedTags(post)}</div>
    </div></a>`;
  return node;
}

function setPreviewCardSelected(cardNode, selected) {
  if (!cardNode) return;
  const postId = Number(cardNode.dataset.postId);
  if (selected) state.selectedPostIds.add(postId); else state.selectedPostIds.delete(postId);
  cardNode.classList.toggle("selected", selected);
  cardNode.setAttribute("aria-selected", selected ? "true" : "false");
}

function updatePreviewSelectionToolbar() {
  const count = state.selectedPostIds.size;
  $("#preview-selection-count").textContent = `${count} selected`;
  $("#preview-selection-toolbar").classList.toggle("hidden", count === 0);
}

function clearPreviewSelection() {
  state.selectedPostIds.clear();
  state.selectionAnchorId = null;
  $$("#post-grid .post-card.selected").forEach(cardNode => setPreviewCardSelected(cardNode, false));
  updatePreviewSelectionToolbar();
}

function selectPreviewPost(currentCard, extendRange) {
  const currentId = Number(currentCard.dataset.postId);
  const cards = $$("#post-grid .post-card");
  if (extendRange && state.selectionAnchorId != null) {
    const anchorIndex = cards.findIndex(cardNode => Number(cardNode.dataset.postId) === state.selectionAnchorId);
    const currentIndex = cards.indexOf(currentCard);
    if (anchorIndex >= 0 && currentIndex >= 0) {
      const [start, end] = [anchorIndex, currentIndex].sort((a, b) => a - b);
      cards.slice(start, end + 1).forEach(cardNode => setPreviewCardSelected(cardNode, true));
    } else {
      setPreviewCardSelected(currentCard, true);
    }
  } else {
    setPreviewCardSelected(currentCard, !state.selectedPostIds.has(currentId));
  }
  if (!extendRange || state.selectionAnchorId == null) state.selectionAnchorId = currentId;
  updatePreviewSelectionToolbar();
}

function statusMatchesPreview(status) {
  return selectedPreviewStatuses().includes(status);
}

async function applyPreviewBulkStatus(status) {
  const postIds = [...state.selectedPostIds];
  if (!postIds.length || state.previewActionRunning) return;
  state.previewActionRunning = true;
  const buttons = [$("#preview-bulk-apply"), $("#preview-bulk-save"), $("#preview-bulk-reject")];
  buttons.forEach(button => { button.disabled = true; });
  try {
    const result = await api("/api/posts/status", {
      method: "PATCH",
      body: JSON.stringify({post_ids: postIds, status}),
    });
    let removed = 0;
    result.post_ids.forEach(postId => {
      const cardNode = $(`#post-grid .post-card[data-post-id="${postId}"]`);
      if (!cardNode) return;
      if (!statusMatchesPreview(status)) {
        cardNode.remove();
        removed += 1;
      } else {
        cardNode.dataset.status = status;
        const statusNode = cardNode.querySelector(".status");
        if (statusNode) statusNode.textContent = status;
      }
    });
    state.offset = Math.max(0, state.offset - removed);
    state.total = Math.max(0, state.total - removed);
    $("#preview-count").textContent = `${state.offset} / ${state.total}`;
    clearPreviewSelection();
    toast(`${result.updated} posts updated`);
    if (removed && state.hasMore) await loadMorePosts();
  } finally {
    state.previewActionRunning = false;
    buttons.forEach(button => { button.disabled = false; });
  }
}

async function savePreviewSelection() {
  const postIds = [...state.selectedPostIds];
  if (!postIds.length || state.previewActionRunning) return;
  state.previewActionRunning = true;
  const buttons = [$("#preview-bulk-apply"), $("#preview-bulk-save"), $("#preview-bulk-reject")];
  buttons.forEach(button => { button.disabled = true; });
  try {
    const result = await api("/api/posts/save", {
      method: "POST",
      body: JSON.stringify({post_ids: postIds}),
    });
    const completedIds = new Set([
      ...result.saved.map(item => Number(item.post_id)),
      ...result.skipped.map(item => Number(item.post_id)),
    ]);
    const failedIds = new Set(result.failed.map(item => Number(item.post_id)));
    let removed = 0;
    completedIds.forEach(postId => {
      const cardNode = $(`#post-grid .post-card[data-post-id="${postId}"]`);
      if (!cardNode) return;
      if (!statusMatchesPreview("saved")) {
        cardNode.remove();
        removed += 1;
      } else {
        cardNode.dataset.status = "saved";
        const statusNode = cardNode.querySelector(".status");
        if (statusNode) statusNode.textContent = "saved";
        setPreviewCardSelected(cardNode, false);
      }
    });
    state.selectedPostIds = failedIds;
    $$("#post-grid .post-card").forEach(cardNode => {
      setPreviewCardSelected(cardNode, failedIds.has(Number(cardNode.dataset.postId)));
    });
    state.offset = Math.max(0, state.offset - removed);
    state.total = Math.max(0, state.total - removed);
    $("#preview-count").textContent = `${state.offset} / ${state.total}`;
    updatePreviewSelectionToolbar();
    const summary = `${result.saved.length} saved${result.skipped.length ? `, ${result.skipped.length} already saved` : ""}`;
    const firstFailure = result.failed[0];
    toast(firstFailure ? `${summary}, ${result.failed.length} failed: #${firstFailure.post_id} ${firstFailure.error}` : summary);
    if (removed && state.hasMore) await loadMorePosts();
  } finally {
    state.previewActionRunning = false;
    buttons.forEach(button => { button.disabled = false; });
  }
}

async function loadMorePosts() {
  if (!state.ready || state.loading || !state.hasMore || state.tab !== "preview") return;
  state.loading = true;
  const generation = state.previewGeneration;
  $("#preview-sentinel").textContent = "Loading...";
  try {
    const data = await api(`/api/posts?${queryString({offset: state.offset, limit: state.batch})}`);
    if (generation !== state.previewGeneration) return;
    const fragment = document.createDocumentFragment();
    data.items.forEach(post => fragment.append(card(post)));
    $("#post-grid").append(fragment);
    state.offset += data.items.length;
    state.total = data.total;
    state.hasMore = data.has_more;
    $("#preview-count").textContent = `${state.offset} / ${state.total}`;
    if (data.preselection_summary) renderPreviewScoreSummary(data.preselection_summary);
    $("#preview-sentinel").textContent = state.hasMore ? "Scroll to load more" : "End of results";
  } catch (error) {
    if (generation === state.previewGeneration) {
      $("#preview-sentinel").textContent = error.message;
      state.hasMore = false;
      toast(error.message);
    }
  } finally {
    if (generation === state.previewGeneration) state.loading = false;
  }
}

function renderPreviewScoreSummary(summary) {
  $("#preview-score-summary").textContent = summary
    ? `Preselection: Best ${signedScore(summary.best)} | Worst ${signedScore(summary.worst)} | Average ${signedScore(summary.average)}`
    : "Preselection: –";
}

async function refreshPreviewCards() {
  const grid = $("#post-grid");
  const existing = new Map([...grid.children].map(node => [Number(node.dataset.postId), node]));
  const targetCount = Math.max(existing.size, state.batch);
  const filters = queryString();
  const generation = (state.previewGeneration || 0) + 1;
  state.previewGeneration = generation;
  state.loading = true;
  let firstPage;
  let page;
  const posts = [];
  try {
    do {
      const params = new URLSearchParams(filters);
      params.set("offset", posts.length);
      params.set("limit", Math.min(200, targetCount - posts.length));
      page = await api(`/api/posts?${params}`);
      if (generation !== state.previewGeneration || state.tab !== "preview") return;
      firstPage ??= page;
      posts.push(...page.items);
    } while (page.has_more && page.items.length && posts.length < targetCount);

    const ids = new Set(posts.map(post => Number(post.id)));
    for (const [id, node] of existing) {
      if (ids.has(id)) continue;
      node.remove();
      state.selectedPostIds.delete(id);
      if (state.selectionAnchorId === id) state.selectionAnchorId = null;
    }

    let position = grid.firstElementChild;
    for (const post of posts) {
      const previous = existing.get(Number(post.id));
      const next = card(post, !previous);
      const current = previous || next;
      if (previous) {
        current.dataset.status = next.dataset.status;
        const meta = current.querySelector(".post-meta");
        const updatedMeta = next.querySelector(".post-meta");
        if (!meta.isEqualNode(updatedMeta)) meta.replaceWith(updatedMeta);
      }
      if (current !== position) grid.insertBefore(current, position);
      position = current.nextElementSibling;
    }
    state.offset = posts.length;
    state.total = page.total;
    state.hasMore = page.has_more;
    $("#preview-count").textContent = `${state.offset} / ${state.total}`;
    $("#preview-sentinel").textContent = state.hasMore ? "Scroll to load more" : "End of results";
    renderPreviewScoreSummary(firstPage.preselection_summary);
    updatePreviewSelectionToolbar();
  } finally {
    if (generation === state.previewGeneration) state.loading = false;
  }
}

function viewerUrl(id) { return `/viewer/${id}?${queryString()}`; }

function installViewerImageGestures(stage, image, {previous, next, onScaleChange}) {
  const pointers = new Map();
  let scale = 1;
  let panX = 0;
  let panY = 0;
  let gestureStart = null;
  let pinchStart = null;
  let hadPinch = false;

  const clamp = (value, minimum, maximum) => Math.min(maximum, Math.max(minimum, value));
  const constrainPan = () => {
    if (scale <= 1) {
      panX = 0;
      panY = 0;
      return;
    }
    const maxX = stage.clientWidth * (scale - 1) / 2;
    const maxY = stage.clientHeight * (scale - 1) / 2;
    panX = clamp(panX, -maxX, maxX);
    panY = clamp(panY, -maxY, maxY);
  };
  const render = () => {
    constrainPan();
    image.style.transform = scale === 1 ? "" : `translate3d(${panX}px, ${panY}px, 0) scale(${scale})`;
    stage.classList.toggle("zoomed", scale > 1);
    onScaleChange?.(scale);
  };
  const setScaleAt = (nextScale, anchorX, anchorY) => {
    const boundedScale = clamp(nextScale, 1, 6);
    const sourceX = (anchorX - panX) / scale;
    const sourceY = (anchorY - panY) / scale;
    scale = boundedScale;
    panX = anchorX - sourceX * scale;
    panY = anchorY - sourceY * scale;
    render();
  };
  const reset = () => {
    scale = 1;
    panX = 0;
    panY = 0;
    render();
  };
  const point = event => ({x: event.clientX, y: event.clientY});
  const midpoint = values => ({
    x: (values[0].x + values[1].x) / 2,
    y: (values[0].y + values[1].y) / 2,
  });
  const distance = values => Math.hypot(values[1].x - values[0].x, values[1].y - values[0].y);

  stage.addEventListener("wheel", event => {
    event.preventDefault();
    const rect = stage.getBoundingClientRect();
    const anchorX = event.clientX - rect.left - rect.width / 2;
    const anchorY = event.clientY - rect.top - rect.height / 2;
    const deltaPixels = event.deltaMode === WheelEvent.DOM_DELTA_LINE
      ? event.deltaY * 16
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
        ? event.deltaY * Math.max(1, stage.clientHeight)
        : event.deltaY;
    setScaleAt(scale * Math.exp(-deltaPixels * 0.0015), anchorX, anchorY);
  }, {passive: false});

  stage.onpointerdown = event => {
    pointers.set(event.pointerId, point(event));
    stage.setPointerCapture?.(event.pointerId);
    if (pointers.size === 1) {
      gestureStart = {x: event.clientX, y: event.clientY, panX, panY};
      hadPinch = false;
    } else if (pointers.size === 2) {
      const values = [...pointers.values()];
      const center = midpoint(values);
      const rect = stage.getBoundingClientRect();
      pinchStart = {
        distance: Math.max(1, distance(values)),
        scale,
        panX,
        panY,
        anchorX: center.x - rect.left - rect.width / 2,
        anchorY: center.y - rect.top - rect.height / 2,
      };
      hadPinch = true;
    }
  };
  stage.onpointermove = event => {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, point(event));
    if (pointers.size >= 2 && pinchStart) {
      event.preventDefault();
      const values = [...pointers.values()].slice(0, 2);
      const center = midpoint(values);
      const rect = stage.getBoundingClientRect();
      const currentAnchorX = center.x - rect.left - rect.width / 2;
      const currentAnchorY = center.y - rect.top - rect.height / 2;
      const sourceX = (pinchStart.anchorX - pinchStart.panX) / pinchStart.scale;
      const sourceY = (pinchStart.anchorY - pinchStart.panY) / pinchStart.scale;
      scale = clamp(pinchStart.scale * distance(values) / pinchStart.distance, 1, 6);
      panX = currentAnchorX - sourceX * scale;
      panY = currentAnchorY - sourceY * scale;
      render();
    } else if (scale > 1 && gestureStart) {
      event.preventDefault();
      panX = gestureStart.panX + event.clientX - gestureStart.x;
      panY = gestureStart.panY + event.clientY - gestureStart.y;
      render();
    }
  };
  const finishPointer = event => {
    if (!pointers.has(event.pointerId)) return;
    const start = gestureStart;
    pointers.delete(event.pointerId);
    if (!hadPinch && scale === 1 && start && matchMedia("(max-width: 850px)").matches) {
      const deltaX = event.clientX - start.x;
      const deltaY = event.clientY - start.y;
      if (Math.abs(deltaX) >= 55 && Math.abs(deltaX) >= Math.abs(deltaY) * 1.2) {
        if (deltaX < 0) next();
        else previous();
      }
    }
    if (pointers.size === 1) {
      const remaining = [...pointers.values()][0];
      gestureStart = {x: remaining.x, y: remaining.y, panX, panY};
    } else if (!pointers.size) {
      gestureStart = null;
      pinchStart = null;
      hadPinch = false;
    }
  };
  stage.onpointerup = finishPointer;
  stage.onpointercancel = finishPointer;
  stage.ondblclick = reset;
  render();
  return {
    reset,
    zoomIn: () => setScaleAt(scale * 1.25, 0, 0),
    zoomOut: () => setScaleAt(scale / 1.25, 0, 0),
  };
}

function viewerTagGroup(title, type, items, detailed = false) {
  const rows = items.length ? items.map(item => {
    const score = item.scoring_excluded ? "off" : Number(item.score || 0).toFixed(1);
    const average = item.scoring_excluded ? "off" : item.average_rating == null ? "-" : Number(item.average_rating).toFixed(1);
    const flags = [item.filename_excluded ? "name" : "", item.fetch_excluded ? "fetch" : "", item.ignore_category_influence ? "cat" : "", item.ignore_recommendation_score ? "pre" : "", item.ignore_llm_input ? "llm" : ""].filter(Boolean).join(", ");
    return `<div class="viewer-tag-row ${item.filename_excluded ? "filename-excluded" : ""}" data-tag-row data-tag="${esc(item.tag)}" data-manual-score="${item.manual_score ?? ""}" data-scoring-excluded="${Boolean(item.scoring_excluded)}" data-filename-excluded="${Boolean(item.filename_excluded)}" data-fetch-excluded="${Boolean(item.fetch_excluded)}" data-ignore-category="${Boolean(item.ignore_category_influence)}" data-ignore-recommendation="${Boolean(item.ignore_recommendation_score)}" data-ignore-llm="${Boolean(item.ignore_llm_input)}" title="Right-click for tag actions">
      <span class="viewer-tag-name">${esc(item.tag)}</span>
      ${detailed ? `<span class="viewer-tag-score">${score}</span><span class="viewer-tag-average">${average}</span><span class="viewer-tag-flags">${esc(flags || "-")}</span>` : ""}
    </div>`;
  }).join("") : `<div class="viewer-tag-empty">No tags</div>`;
  return `<section class="viewer-tag-group tag-${type}"><header><strong>${title}</strong>${detailed ? "<span>Score</span><span>Avg</span><span>Flags</span>" : ""}</header><div class="viewer-tag-rows">${rows}</div></section>`;
}

function viewerStatusButton(value, label, current, title = "") {
  return `<button type="button" class="viewer-status-button status-${value} ${value === current ? "active" : ""}" data-viewer-status="${value}"${title ? ` title="${esc(title)}"` : ""}>${label}</button>`;
}

function ratingLabel(value) {
  return ({g: "general", s: "sensitive", q: "questionable", e: "explicit"})[value] || value || "-";
}

function viewerFamilyStrip(data) {
  const items = data.related_posts || [];
  if (!items.length) return "";
  return `<div class="viewer-family-strip" aria-label="Parent and child posts">${items.map(item => {
    const relation = item.relation === "parent" ? "Parent" : item.relation === "current" ? "Current" : "Child";
    const saved = item.locally_saved ? "Saved locally" : "DB / remote only";
    return `<button type="button" class="viewer-family-tile ${item.relation === "current" ? "active" : ""} ${item.locally_saved ? "saved" : ""}" data-related-post="${item.id}" title="Open ${relation.toLowerCase()} post ${item.id}">
      <span class="viewer-family-relation">${relation}</span>
      <img src="${item.thumbnail_url}" loading="eager" decoding="async" alt="${relation} post ${item.id}">
      <strong>#${item.id}</strong>
      <span>${esc(item.status)} | ${saved}</span>
    </button>`;
  }).join("")}</div>`;
}

function booleanData(element, name) {
  return element.dataset[name] === "true" || element.dataset[name] === "1";
}

function tagContextMetadata(element) {
  const manual = element.dataset.manualScore;
  return {
    tag: element.dataset.tag,
    manual_score: manual === "" || manual == null ? null : Number(manual),
    scoring_excluded: booleanData(element, "scoringExcluded"),
    filename_excluded: booleanData(element, "filenameExcluded"),
    fetch_excluded: booleanData(element, "fetchExcluded"),
    ignore_category_influence: booleanData(element, "ignoreCategory"),
    ignore_recommendation_score: booleanData(element, "ignoreRecommendation"),
    ignore_llm_input: booleanData(element, "ignoreLlm"),
  };
}

function applyTagContextMetadata(tag, metadata) {
  $$('[data-tag-row]').filter(row => row.dataset.tag === tag).forEach(row => {
    row.dataset.manualScore = metadata.manual_score ?? "";
    row.dataset.scoringExcluded = String(Boolean(metadata.scoring_excluded));
    row.dataset.filenameExcluded = String(Boolean(metadata.filename_excluded));
    row.dataset.fetchExcluded = String(Boolean(metadata.fetch_excluded));
    row.dataset.ignoreCategory = String(Boolean(metadata.ignore_category_influence));
    row.dataset.ignoreRecommendation = String(Boolean(metadata.ignore_recommendation_score));
    row.dataset.ignoreLlm = String(Boolean(metadata.ignore_llm_input));
    row.classList.toggle("filename-excluded", Boolean(metadata.filename_excluded));
    const scoreNode = row.querySelector(".viewer-tag-score");
    if (scoreNode) scoreNode.textContent = metadata.scoring_excluded ? "off" : Number(metadata.score || 0).toFixed(1);
    const flags = [metadata.filename_excluded ? "name" : "", metadata.fetch_excluded ? "fetch" : "", metadata.ignore_category_influence ? "cat" : "", metadata.ignore_recommendation_score ? "pre" : "", metadata.ignore_llm_input ? "llm" : ""].filter(Boolean).join(", ");
    const flagNode = row.querySelector(".viewer-tag-flags");
    if (flagNode) flagNode.textContent = flags || "-";
  });
}

function contextAction(action, label, danger = false) {
  return `<button type="button" role="menuitem" data-tag-action="${action}" class="${danger ? "danger-text" : ""}">${label}</button>`;
}

function openTagContextMenu(event, element) {
  event.preventDefault();
  const menu = $("#tag-context-menu");
  const meta = tagContextMetadata(element);
  menu.context = {meta, source: element.closest("#viewer") ? "viewer" : "tags"};
  menu.innerHTML = `<div class="context-title">${esc(meta.tag)}</div>
    ${contextAction("filename", meta.filename_excluded ? "Remove filename exclude" : "Exclude from filename")}
    ${contextAction("fetch", meta.fetch_excluded ? "Remove fetch exclude" : "Exclude from fetch")}
    <div class="context-separator"></div>
    <div class="context-heading">Scoring / usage</div>
    ${contextAction("manual", meta.manual_score == null ? "Set manual score..." : `Edit manual score (${meta.manual_score})...`)}
    ${meta.manual_score == null ? "" : contextAction("manual-clear", "Clear manual score")}
    ${contextAction("scoring", meta.scoring_excluded ? "Enable legacy scoring" : "Exclude from legacy scoring")}
    ${contextAction("category", meta.ignore_category_influence ? "Use category hint again" : "Ignore category hint")}
    ${contextAction("recommendation", meta.ignore_recommendation_score ? "Use preselection again" : "Ignore preselection")}
    ${contextAction("llm", meta.ignore_llm_input ? "Use LLM input again" : "Ignore LLM input")}
    ${contextAction("all-ignore", "Ignore for all automatic scores")}
    ${contextAction("all-use", "Use for all automatic scores again")}
    <div class="context-separator"></div>
    ${contextAction("copy", "Copy tag")}
    ${contextAction("search", "Search tag in Preview")}`;
  menu.classList.remove("hidden");
  const width = 270;
  const height = Math.min(menu.scrollHeight, window.innerHeight - 12);
  menu.style.left = `${Math.max(6, Math.min(event.clientX, window.innerWidth - width - 6))}px`;
  menu.style.top = `${Math.max(6, Math.min(event.clientY, window.innerHeight - height - 6))}px`;
}

async function runTagContextAction(action) {
  const menu = $("#tag-context-menu");
  const {meta, source} = menu.context || {};
  if (!meta) return;
  let payload = null;
  if (action === "filename") payload = {filename_excluded: !meta.filename_excluded};
  if (action === "fetch") payload = {fetch_excluded: !meta.fetch_excluded};
  if (action === "scoring") payload = {scoring_excluded: !meta.scoring_excluded};
  if (action === "category") payload = {ignore_category_influence: !meta.ignore_category_influence};
  if (action === "recommendation") payload = {ignore_recommendation_score: !meta.ignore_recommendation_score};
  if (action === "llm") payload = {ignore_llm_input: !meta.ignore_llm_input};
  if (action === "all-ignore") payload = {ignore_category_influence: true, ignore_recommendation_score: true, ignore_llm_input: true};
  if (action === "all-use") payload = {ignore_category_influence: false, ignore_recommendation_score: false, ignore_llm_input: false};
  if (action === "manual-clear") payload = {manual_score: null};
  if (action === "manual") {
    const entered = prompt(`Manual score for '${meta.tag}' (-10 to +10):`, meta.manual_score ?? 0);
    if (entered == null) return;
    const score = Number(entered);
    if (!Number.isFinite(score) || score < -10 || score > 10) throw new Error("Manual score must be between -10 and 10");
    payload = {manual_score: score};
  }
  if (action === "copy") {
    await navigator.clipboard.writeText(meta.tag);
    toast("Tag copied");
    return;
  }
  if (action === "search") {
    showTab("preview");
    $("#preview-search").value = meta.tag;
    await resetPreview();
    return;
  }
  if (!payload) return;
  const updated = await api("/api/tags/settings", {method: "PATCH", body: JSON.stringify({tag: meta.tag, ...payload})});
  toast("Tag settings saved");
  if (source === "viewer") {
    applyTagContextMetadata(meta.tag, updated);
    if (!["filename", "fetch"].includes(action) && state.viewerPostId != null) {
      await openViewer(state.viewerPostId, false);
    }
  } else await loadTags();
}

async function openViewer(postId, push = true, historyMode = "append") {
  try {
    if (state.tab !== "viewer") state.viewerReturnTab = state.tab === "slideshow" ? "slideshow" : "preview";
    state.tab = "viewer";
    const params = new URLSearchParams(location.search);
    const filters = {
      status: params.get("status") || queryState().status,
      rating: params.get("rating") || queryState().rating,
      search: params.get("search") || queryState().search,
      sort: params.get("sort") || queryState().sort,
    };
    setPreviewStatuses(filters.status);
    setPreviewRatings(filters.rating);
    $("#preview-search").value = filters.search;
    $("#preview-sort").value = filters.sort;
    const data = await api(`/api/posts/${postId}?${new URLSearchParams(filters)}`);
    state.viewerPostId = Number(postId);
    recordViewerHistory(postId, historyMode);
    if (push) history.pushState({viewer: postId}, "", viewerUrl(postId));
    $("#tabs").classList.add("hidden");
    $$(".view").forEach(node => node.classList.add("hidden"));
    const viewer = $("#viewer");
    viewer.classList.remove("hidden");
    const nav = data.navigation;
    const tags = data.typed_tags;
    const familyStrip = viewerFamilyStrip(data);
    const stripItems = viewerStripItems(data);
    const activeStripIndex = stripItems.findIndex(item => Number(item.id) === Number(data.id));
    const strip = stripItems.map((item, index) => `<button class="viewer-strip-tile ${Number(item.id) === Number(data.id) ? "active" : ""}" data-strip-post="${item.id}" title="Open post ${item.id}">
      <span>${index < activeStripIndex ? "Previous" : index === activeStripIndex ? "Current" : "Next"}</span>
      <img src="${item.thumbnail_url}" loading="eager" decoding="async" alt="Post ${item.id}">
      <strong>#${item.id}</strong>
    </button>`).join("");
    const historyPreviousId = state.viewerHistoryIndex > 0 ? state.viewerHistory[state.viewerHistoryIndex - 1] : null;
    const historyNextId = state.viewerHistoryIndex < state.viewerHistory.length - 1 ? state.viewerHistory[state.viewerHistoryIndex + 1] : null;
    const previousId = historyPreviousId ?? nav.previous_id;
    const nextId = historyNextId ?? nav.next_id;
    const positionText = nav.index >= 0
      ? `Position ${nav.index + 1} / ${nav.total}`
      : `Recent review ${state.viewerHistoryIndex + 1} / ${state.viewerHistory.length}`;
    const rating = Math.max(0, Math.min(10, Math.round(Number(data.stars || 0))));
    const mobileActions = data.final_file_path ? "" : `<div class="viewer-mobile-actions" aria-label="Post actions">
      <button type="button" class="danger" data-mobile-status="rejected">Reject</button>
      <button type="button" class="primary" data-viewer-save>Save</button>
      <button type="button" class="potential" data-mobile-status="potential">Potential</button>
    </div>`;
    viewer.innerHTML = `<div class="viewer-toolbar">
      <button class="icon-button" id="viewer-back" title="Back to preview" aria-label="Back">&#8592;</button>
      <label class="viewer-fit"><input id="viewer-fit" type="checkbox" checked> Fit</label>
      <a class="button-link" id="viewer-original" href="${esc(data.original_post_url)}" target="_blank" rel="noreferrer" title="Open original post (O)">Original Post</a>
      <button type="button" id="viewer-copy-link">Copy Link</button>
      <button type="button" class="primary" id="viewer-save" data-viewer-save title="Save final file (F)">Save</button>
      <div class="viewer-zoom-controls" aria-label="Image zoom">
        <button type="button" class="icon-button" id="viewer-zoom-out" title="Zoom out" aria-label="Zoom out">&#8722;</button>
        <button type="button" id="viewer-zoom-reset" title="Reset zoom"><span id="viewer-zoom-value">100%</span></button>
        <button type="button" class="icon-button" id="viewer-zoom-in" title="Zoom in" aria-label="Zoom in">+</button>
      </div>
      <span class="viewer-toolbar-spacer"></span>
      <strong>Post #${data.id}</strong>
    </div>
    <div class="viewer-info">ID ${data.id} - ${esc(ratingLabel(data.rating))} - Score: ${data.score ?? 0} | Preselection: ${signedScore(data.recommendation_score)} | LLM: ${data.llm_score == null ? "-" : signedScore(data.llm_score)} | Favorites: ${data.fav_count ?? 0} | Parent: ${data.parent_id ?? "-"} | Parent/Child known: ${data.related_known_count || 0} | related locally saved: ${data.related_saved_count || 0}</div>
    <div class="viewer-layout">
      <div class="viewer-content ${familyStrip ? "has-family" : ""}">
        <div class="viewer-stage" id="viewer-stage"><img id="viewer-image" src="${data.image_url}" alt="Post ${data.id}" draggable="false"></div>
        ${mobileActions}
        ${familyStrip}
        <div class="viewer-strip" aria-label="Nearby posts">${strip}</div>
        <div class="viewer-controls">
          <div class="viewer-rating"><span id="viewer-rating-label">Personal Rating: ${rating}/10</span><div class="viewer-stars">${Array.from({length: 10}, (_, i) => `<button type="button" data-rating="${i + 1}" class="${i < rating ? "active" : ""}" title="Rate ${i + 1} of 10">&#9733;</button>`).join("")}</div></div>
          <button class="viewer-nav-button" id="viewer-prev" ${previousId == null ? "disabled" : ""}>&#8249; Previous</button>
          <strong class="viewer-position">${positionText}</strong>
          <button class="viewer-nav-button" id="viewer-next" ${nextId == null ? "disabled" : ""}>Next &#8250;</button>
          <label class="viewer-category">Category <select id="viewer-category"><option value="">Unassigned</option>${data.categories.map(c => `<option value="${c.id}" ${Number(c.id) === Number(data.category_id) ? "selected" : ""}>${esc(c.name)}${Number(c.id) === Number(data.category_id) && data.category_source === "automatic" ? " (suggested)" : ""}</option>`).join("")}</select></label>
        </div>
        <div class="viewer-path"><strong>Target Path</strong><span>${esc(data.final_file_path || "Not saved locally")}</span></div>
      </div>
      <aside class="viewer-sidebar">
        <div class="viewer-statuses">
          ${viewerStatusButton("new", "New", data.status, "Set status to New (N)")}
          ${viewerStatusButton("potential", "High Potential", data.status, "Set status to High Potential (H)")}
          ${viewerStatusButton("rejected", "Rejected", data.status, "Reject post (Delete)")}
          ${viewerStatusButton("saved", "Saved", data.status)}
        </div>
        <label class="viewer-auto-next"><input id="viewer-next-after-status" type="checkbox" ${state.nextAfterStatusChange ? "checked" : ""}> Next after status change</label>
        <div class="viewer-tag-top">
          ${viewerTagGroup("Artist", "artist", tags.artist)}
          ${viewerTagGroup("Series / Copyright", "copyright", tags.copyright)}
          ${viewerTagGroup("Character", "character", tags.character)}
        </div>
        ${viewerTagGroup("General", "general", tags.general, true)}
        ${viewerTagGroup("Meta", "meta", tags.meta, true)}
        <label class="viewer-tag-filter"><input id="viewer-filename-filter" type="checkbox"> Show only tags allowed in filenames</label>
        <div class="viewer-details"><span>${data.image_width || 0} x ${data.image_height || 0}</span><span>${esc(data.file_ext || "")}</span><span>${esc(data.status || "new")}</span></div>
      </aside>
    </div>`;
    $("#viewer-filename-filter").checked = state.viewerFilenameFilter;
    $("#viewer").classList.toggle("hide-filename-excluded", state.viewerFilenameFilter);
    $("#viewer-back").onclick = () => showTab(state.viewerReturnTab);
    $("#viewer-prev").onclick = () => previousId != null && openViewer(previousId, true, historyPreviousId != null ? "back" : "append");
    $("#viewer-next").onclick = () => nextId != null && openViewer(nextId, true, historyNextId != null ? "forward" : "append");
    const openNextViewerPost = () => nextId != null
      ? openViewer(nextId, true, historyNextId != null ? "forward" : "append")
      : null;
    const imageGestures = installViewerImageGestures($("#viewer-stage"), $("#viewer-image"), {
      previous: () => previousId != null && $("#viewer-prev").click(),
      next: () => nextId != null && $("#viewer-next").click(),
      onScaleChange: scale => { $("#viewer-zoom-value").textContent = `${Math.round(scale * 100)}%`; },
    });
    $("#viewer-zoom-in").onclick = imageGestures.zoomIn;
    $("#viewer-zoom-out").onclick = imageGestures.zoomOut;
    $("#viewer-zoom-reset").onclick = imageGestures.reset;
    $("#viewer-fit").onchange = event => {
      const nativeSize = !event.target.checked;
      imageGestures.reset();
      $("#viewer-stage").classList.toggle("native-size", nativeSize);
      $("#viewer-image").classList.toggle("native-size", nativeSize);
      event.target.blur();
    };
    $("#viewer-copy-link").onclick = () => navigator.clipboard.writeText(data.original_post_url).then(() => toast("Link copied"));
    let viewerActionRunning = false;
    const saveViewerPost = async () => {
      if (viewerActionRunning) return;
      const overwriteExisting = Boolean(data.final_file_path);
      if (overwriteExisting && !confirm(`Replace the existing saved file?\n\n${data.final_file_path}`)) return;
      viewerActionRunning = true;
      const actionButtons = $$('[data-viewer-save], [data-mobile-status], [data-viewer-status]');
      actionButtons.forEach(button => { button.disabled = true; });
      try {
        const categoryValue = $("#viewer-category").value;
        const result = await api(`/api/posts/${data.id}/save`, {
          method: "POST",
          body: JSON.stringify({
            category_id: categoryValue ? Number(categoryValue) : null,
            overwrite_existing: overwriteExisting,
          }),
        });
        toast(`Saved to ${result.final_path}`);
        if (nextId != null) await openNextViewerPost();
        else await openViewer(data.id, false);
      } catch (error) {
        toast(error.message);
      } finally {
        viewerActionRunning = false;
        actionButtons.forEach(button => { if (document.body.contains(button)) button.disabled = false; });
      }
    };
    $$('[data-viewer-save]').forEach(button => { button.onclick = saveViewerPost; });
    $("#viewer-filename-filter").onchange = event => {
      state.viewerFilenameFilter = event.target.checked;
      $("#viewer").classList.toggle("hide-filename-excluded", event.target.checked);
      event.target.blur();
    };
    $("#viewer-next-after-status").onchange = async event => {
      const checkbox = event.target;
      const previous = state.nextAfterStatusChange;
      state.nextAfterStatusChange = checkbox.checked;
      checkbox.blur();
      try {
        await api("/api/viewer/settings", {
          method: "PUT",
          body: JSON.stringify({next_after_status_change: state.nextAfterStatusChange}),
        });
        toast("Viewer preference saved");
      } catch (error) {
        state.nextAfterStatusChange = previous;
        checkbox.checked = previous;
        toast(error.message);
      }
    };
    $$('[data-strip-post]').forEach(button => button.onclick = () => openViewer(Number(button.dataset.stripPost)));
    $$('[data-related-post]').forEach(button => button.onclick = () => {
      const relatedId = Number(button.dataset.relatedPost);
      if (relatedId !== Number(data.id)) openViewer(relatedId);
    });
    const setViewerStatus = async (status, forceNext = false) => {
      if (viewerActionRunning) return;
      viewerActionRunning = true;
      const statusButtons = $$('[data-viewer-status]');
      const actionButtons = [...statusButtons, ...$$('[data-mobile-status], [data-viewer-save]')];
      actionButtons.forEach(item => { item.disabled = true; });
      try {
        await api(`/api/posts/${data.id}`, {method: "PATCH", body: JSON.stringify({status})});
        statusButtons.forEach(item => item.classList.toggle("active", item.dataset.viewerStatus === status));
        toast("Status saved");
        if ((forceNext || state.nextAfterStatusChange) && nextId != null) await openNextViewerPost();
      } catch (error) {
        toast(error.message);
      } finally {
        viewerActionRunning = false;
        actionButtons.forEach(item => { if (document.body.contains(item)) item.disabled = false; });
      }
    };
    $$('[data-viewer-status]').forEach(button => {
      button.onclick = () => setViewerStatus(button.dataset.viewerStatus);
    });
    $$('[data-mobile-status]').forEach(button => {
      button.onclick = () => setViewerStatus(button.dataset.mobileStatus, true);
    });
    $$('[data-rating]').forEach(button => button.onclick = async () => {
      const stars = Number(button.dataset.rating);
      await api(`/api/posts/${data.id}`, {method: "PATCH", body: JSON.stringify({stars})});
      $$('[data-rating]').forEach(item => item.classList.toggle("active", Number(item.dataset.rating) <= stars));
      $("#viewer-rating-label").textContent = `Personal Rating: ${stars}/10`;
    });
    $("#viewer-category").onchange = async event => {
      event.target.blur();
      const select = event.target;
      if (!select.value) return;
      select.disabled = true;
      try {
        const result = await api(`/api/posts/${data.id}`, {method: "PATCH", body: JSON.stringify({category_id: Number(select.value)})});
        data.category_id = result.category_id;
        data.category = result.category;
        data.category_source = result.category_source;
        [...select.options].forEach(option => {
          option.textContent = option.textContent.replace(/ \(suggested\)$/, "");
        });
        toast(`Category saved: ${result.category}`);
      } catch (error) {
        select.value = data.category_id == null ? "" : String(data.category_id);
        toast(error.message);
      } finally {
        select.disabled = false;
      }
    };
  } catch (error) { toast(error.message); }
}

function renderFetch(data) {
  $("#fetch-start").disabled = data.running;
  $("#fetch-cancel").disabled = !data.running || data.cancelling;
  $("#global-status").textContent = data.running ? (data.message || "Fetch running") : "Ready";
  const progress = data.progress || {};
  $("#fetch-state").innerHTML = `<dt>State</dt><dd>${esc(data.phase)}</dd><dt>Message</dt><dd>${esc(data.message || "-")}</dd><dt>Started</dt><dd>${esc(data.started_at || "-")}</dd><dt>Query</dt><dd>${esc(progress.query || "-")}</dd><dt>Seen</dt><dd>${progress.seen_total ?? 0}</dd><dt>Inserted</dt><dd>${progress.inserted_posts ?? 0}</dd><dt>Known</dt><dd>${progress.known_posts ?? 0}</dd>`;
  $("#fetch-result").textContent = data.error || (data.result ? JSON.stringify(data.result, null, 2) : "");
  if (data.finished_at && data.finished_at !== state.historyFinishedAt) {
    state.historyFinishedAt = data.finished_at;
    if (state.tab === "fetch") loadFetchHistory();
  }
}

async function pollFetch() {
  try { renderFetch(await api("/api/fetch")); } catch (_) {}
  if (state.tab === "fetch") {
    try { renderScheduleStatus(await api("/api/scheduler")); } catch (_) {}
  }
}

function formatTimestamp(value) {
  if (!value) return "Never";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toLocaleString();
}

function renderScheduleStatus(data) {
  const status = data.last_status ? String(data.last_status) : "never run";
  $("#schedule-state").innerHTML = `<dt>Preset</dt><dd>${esc(data.preset_name || "Not selected")}</dd><dt>Last automatic start</dt><dd>${esc(formatTimestamp(data.last_started_at))}</dd><dt>Last automatic finish</dt><dd>${esc(formatTimestamp(data.last_finished_at))}</dd><dt>Result</dt><dd>${esc(status)}</dd>`;
}

function applySchedule(data) {
  state.scheduledPresetName = data.preset_name || "";
  $("#schedule-enabled").checked = data.enabled;
  $("#schedule-hours").value = data.interval_hours;
  if (state.fetchPresets.has(state.scheduledPresetName)) $("#schedule-preset").value = state.scheduledPresetName;
  renderScheduleStatus(data);
}

function renderFetchHistory(data) {
  const items = data.items || [];
  $("#fetch-history").innerHTML = items.map((run, index) => {
    const result = run.result || {};
    const rows = result.query_results || [];
    const summary = `${formatTimestamp(run.started_at)} | ${run.scheduled ? "automatic" : "manual"} | ${run.preset_name || "edited settings"} | ${run.status || "unknown"} | ${result.inserted_posts ?? 0} new / ${result.seen_posts ?? 0} seen`;
    return `<details class="fetch-history-run" ${index === 0 ? "open" : ""}><summary>${esc(summary)}</summary>
      ${run.error ? `<div class="fetch-history-error">${esc(run.error)}</div>` : ""}
      <div class="table-wrap"><table><thead><tr><th>Query</th><th>Seen</th><th>New</th><th>Known</th><th>Tag excluded</th><th>Resolution excluded</th><th>Stop</th></tr></thead><tbody>
      ${rows.map(row => `<tr><td>${esc(row.query)}</td><td>${row.seen_posts ?? 0}</td><td>${row.inserted_posts ?? 0}</td><td>${row.updated_posts ?? 0}</td><td>${row.fetch_excluded_posts ?? 0}</td><td>${row.resolution_excluded_posts ?? 0}</td><td>${row.known_streak_stopped ? "known streak" : ""}</td></tr>`).join("") || `<tr><td colspan="7">No query details recorded</td></tr>`}
      </tbody></table></div></details>`;
  }).join("") || `<div class="empty-state">No completed fetches recorded yet.</div>`;
}

async function loadFetchHistory() {
  try { renderFetchHistory(await api("/api/fetch-history")); } catch (error) { toast(error.message); }
}

function updateFetchSourceFields() {
  const saved = $("#fetch-source").value === "saved_searches";
  $("#fetch-query-field").classList.toggle("hidden", saved);
  $("#fetch-saved-labels-field").classList.toggle("hidden", !saved);
  $("#fetch-saved-queries-field").classList.toggle("hidden", !saved);
}

function applyFetchPreset(payload) {
  state.fetchPresetPayload = {...payload};
  $("#fetch-source").value = payload.source_mode === "saved_searches" ? "saved_searches" : "tags";
  $("#fetch-query").value = payload.manual_query || payload.search_tags || "order:id_desc";
  $("#fetch-saved-labels").value = payload.saved_search_labels || "";
  $("#fetch-saved-queries").value = payload.saved_search_queries || "";
  $("#fetch-per-query").value = payload.max_posts_per_query || 200;
  $("#fetch-total").value = payload.max_total_posts || 500;
  $("#fetch-known").value = payload.max_consecutive_known_posts || 0;
  $$('[data-fetch-rating]').forEach(select => {
    select.value = payload.rating_states?.[select.dataset.fetchRating] || "neutral";
  });
  updateFetchSourceFields();
}

function currentFetchPayload() {
  return {
    ...state.fetchPresetPayload,
    source_mode: $("#fetch-source").value,
    manual_query: $("#fetch-query").value.trim(),
    saved_search_labels: $("#fetch-saved-labels").value.trim(),
    saved_search_queries: $("#fetch-saved-queries").value.trim(),
    max_posts_per_query: Number($("#fetch-per-query").value),
    max_total_posts: Number($("#fetch-total").value),
    max_consecutive_known_posts: Number($("#fetch-known").value),
    rating_states: Object.fromEntries($$('[data-fetch-rating]').map(select => [select.dataset.fetchRating, select.value])),
  };
}

async function loadFetchPresets(selectedName = null) {
  try {
    const data = await api("/api/fetch-presets");
    state.fetchPresets = new Map(data.items.map(item => [item.name, item.payload]));
    const select = $("#fetch-preset");
    const selected = selectedName ?? select.value;
    select.innerHTML = `<option value="">No preset</option>${data.items.map(item => `<option value="${esc(item.name)}">${esc(item.name)}</option>`).join("")}`;
    const scheduleSelect = $("#schedule-preset");
    scheduleSelect.innerHTML = `<option value="">Select preset</option>${data.items.map(item => `<option value="${esc(item.name)}">${esc(item.name)}</option>`).join("")}`;
    if (state.fetchPresets.has(state.scheduledPresetName)) scheduleSelect.value = state.scheduledPresetName;
    if (selected && state.fetchPresets.has(selected)) select.value = selected;
    $("#fetch-preset-delete").disabled = !select.value;
  } catch (error) { toast(error.message); }
}

async function saveFetchPreset() {
  const name = $("#fetch-preset-name").value.trim();
  if (!name) throw new Error("Enter a preset name");
  await api(`/api/fetch-presets/${encodeURIComponent(name)}`, {method: "PUT", body: JSON.stringify({payload: currentFetchPayload()})});
  await loadFetchPresets(name);
  toast("Fetch preset saved");
}

async function deleteFetchPreset() {
  const name = $("#fetch-preset").value;
  if (!name || !confirm(`Delete fetch preset '${name}'?`)) return;
  await api(`/api/fetch-presets/${encodeURIComponent(name)}`, {method: "DELETE"});
  state.fetchPresetPayload = {};
  $("#fetch-preset-name").value = "";
  await loadFetchPresets("");
  toast("Fetch preset deleted");
}

function updateImportSelection() {
  const selected = $$('#import-rows input[type="checkbox"]:checked').length;
  const selectable = $$('#import-rows input[type="checkbox"]:not(:disabled)').length;
  $("#import-selected").textContent = `${selected} ausgewählt`;
  $("#import-run").disabled = selected === 0 || !$("#import-category").value;
  $("#import-select-all").checked = selectable > 0 && selected === selectable;
}

function renderImportState(data) {
  const progress = data.progress || {};
  $("#import-state").textContent = data.error || data.message || data.phase || "Bereit";
  $("#import-count").textContent = data.running && progress.total
    ? `${progress.current || 0} / ${progress.total}`
    : `${(data.candidates || []).length} Dateien`;
  $("#import-scan").disabled = data.running || !data.configured;
  $("#import-run").disabled = data.running;
  const categories = data.categories || [];
  const previousCategory = $("#import-category").value;
  $("#import-category").innerHTML = `<option value="">Kategorie wählen</option>${categories.map(item => `<option value="${item.id}">${esc(item.name)} (${esc(item.folder_name)})</option>`).join("")}`;
  if (categories.some(item => String(item.id) === previousCategory)) $("#import-category").value = previousCategory;

  const candidates = data.candidates || [];
  const signature = candidates.map(item => `${item.path}:${item.confidence}:${item.importable}`).join("\n");
  if (signature !== state.importSignature) {
    state.importSignature = signature;
    state.importCandidates = candidates;
    $("#import-rows").innerHTML = candidates.map((item, index) => {
      const enabled = Boolean(item.importable);
      const checked = enabled && item.confidence === "high";
      const resolution = item.local_width && item.local_height ? `${item.local_width} × ${item.local_height}` : "-";
      const confidenceLabel = item.confidence === "high" ? "Match" : item.confidence === "questionable" ? "Prüfen" : "Kein Match";
      return `<tr class="confidence-${esc(item.confidence)}"><td><input type="checkbox" data-import-index="${index}" ${checked ? "checked" : ""} ${enabled ? "" : "disabled"}></td><td>${confidenceLabel}</td><td>${item.post_id || "-"}</td><td title="${esc(item.path)}">${esc(item.filename)}</td><td>${resolution}</td><td title="${esc(item.reason)}">${esc(item.reason)}</td></tr>`;
    }).join("") || `<tr><td colspan="6">Keine Dateien gescannt</td></tr>`;
  }
  if (data.result && data.phase === "done") {
    $("#import-result").textContent = JSON.stringify(data.result, null, 2);
    $("#import-result").classList.remove("hidden");
  } else if (data.phase !== "done") {
    $("#import-result").classList.add("hidden");
  }
  if (!data.configured) $("#import-state").textContent = "DANBOORU_IMPORT_DIR ist nicht konfiguriert";
  updateImportSelection();
}

async function loadImportStatus() {
  try { renderImportState(await api("/api/import")); } catch (error) { toast(error.message); }
}

async function scanImport(event) {
  event.preventDefault();
  state.importSignature = "";
  await api("/api/import/scan", {method: "POST", body: JSON.stringify({path: $("#import-path").value.trim() || ".", recursive: $("#import-recursive").checked})});
  await loadImportStatus();
}

async function runImport(event) {
  event.preventDefault();
  const paths = $$('#import-rows input[type="checkbox"]:checked').map(input => state.importCandidates[Number(input.dataset.importIndex)]?.path).filter(Boolean);
  await api("/api/import/run", {method: "POST", body: JSON.stringify({category_id: Number($("#import-category").value), candidate_paths: paths, fetch_thumbnails: $("#import-thumbnails").checked})});
  await loadImportStatus();
}

async function loadTags() {
  try {
    const params = new URLSearchParams({search: $("#tag-search").value, tag_type: $("#tag-type").value, limit: 200});
    const data = await api(`/api/tags?${params}`);
    $("#tag-rows").innerHTML = data.items.map((tag, index) => `<tr data-tag-row data-tag="${esc(tag.tag)}" data-manual-score="${tag.manual_score}" data-scoring-excluded="${Boolean(tag.scoring_excluded)}" data-filename-excluded="${Boolean(tag.filename_excluded)}" data-fetch-excluded="${Boolean(tag.fetch_excluded)}" data-ignore-category="${Boolean(tag.ignore_category_influence)}" data-ignore-recommendation="${Boolean(tag.ignore_recommendation_score)}" data-ignore-llm="${Boolean(tag.ignore_llm_input)}" title="Right-click for tag actions"><td>${esc(tag.tag)}</td><td>${esc(tag.tag_type)}</td><td>${tag.post_count}</td><td>${tag.average_rating == null ? "-" : Number(tag.average_rating).toFixed(2)}</td><td><input class="tag-score" type="number" step="0.25" value="${tag.manual_score}"></td><td><input class="tag-alias" type="text" value="${esc(tag.alias_tag)}"></td><td><input class="tag-score-off" type="checkbox" ${tag.scoring_excluded ? "checked" : ""}></td><td><input class="tag-fetch-off" type="checkbox" ${tag.fetch_excluded ? "checked" : ""}></td><td><button data-save-tag="${index}">Save</button></td></tr>`).join("");
  } catch (error) { toast(error.message); }
}

async function saveTag(button) {
  const row = button.closest("tr");
  const score = row.querySelector(".tag-score").value;
  await api("/api/tags/settings", {method:"PATCH", body:JSON.stringify({tag:row.dataset.tag, alias:row.querySelector(".tag-alias").value, manual_score:score === "" ? null : Number(score), scoring_excluded:row.querySelector(".tag-score-off").checked, fetch_excluded:row.querySelector(".tag-fetch-off").checked})});
  toast("Tag saved");
}

async function loadCategories() {
  try {
    const data = await api("/api/categories");
    $("#category-list").innerHTML = data.items.map(c => `<div class="list-row"><span>${c.sort_order}</span><strong>${esc(c.name)}</strong><span>${esc(c.folder_name)}</span><button class="danger" data-delete-category="${c.id}">Delete</button></div>`).join("") || "No categories";
  } catch (error) { toast(error.message); }
}

async function loadConfig() {
  refreshWebUpdate();
  try {
    const data = await api("/api/settings");
    $("#config-form").innerHTML = `<label>Danbooru URL <input name="base_url" value="${esc(data.base_url)}"></label><label>Username <input name="username" value="${esc(data.username || "")}"></label><label>API key <input name="api_key" type="password" placeholder="${data.api_key_configured ? "Configured" : "Not configured"}"></label><label>Request timeout <input name="request_timeout_seconds" type="number" value="${data.request_timeout_seconds}"></label><label>Minimum request interval <input name="request_min_interval_seconds" type="number" step="0.05" value="${data.request_min_interval_seconds}"></label><button class="primary" type="submit">Save configuration</button><small>Database: ${esc(data.database_file)}</small>`;
  } catch (error) { toast(error.message); }
}

let webUpdateTimer;
let awaitingWebUpdate = false;
let webUpdateSubmitting = false;

async function refreshWebUpdate() {
  clearTimeout(webUpdateTimer);
  const message = $("#web-update-status");
  const button = $("#web-update-submit");
  try {
    const {status} = await api("/api/web-update", {cache: "no-store"});
    const [phase, detail] = status.split(":");
    const labels = {
      disabled: "Web-Updates sind deaktiviert.",
      unavailable: "Der Update-Dienst auf dem NAS ist noch nicht bereit.",
      idle: "Der Update-Dienst ist bereit.",
      queued: "Update angefordert. Warte auf den NAS-Dienst …",
      checkout: "Prüfe das Repository …",
      pull: "Hole den neuesten Stand von GitHub …",
      build: "Baue das Docker-Image …",
      restart: "Starte den Manager neu …",
      health: "Prüfe, ob der Manager wieder erreichbar ist …"
    };
    const ready = ["idle", "done", "failed"].includes(phase);
    awaitingWebUpdate = !ready && !["disabled", "unavailable"].includes(phase);
    message.textContent = phase === "done" ? `Manager läuft mit Commit ${detail}. Lade die Seite neu.`
      : phase === "failed" ? `Update fehlgeschlagen (${detail}). Details stehen im Dienstprotokoll des NAS.`
      : labels[phase];
    button.classList.toggle("hidden", !ready);
    $("#web-update-token-label").classList.toggle("hidden", !ready);
    if (awaitingWebUpdate) webUpdateTimer = setTimeout(refreshWebUpdate, 3000);
  } catch (error) {
    message.textContent = awaitingWebUpdate ? "Warte, bis der Manager wieder erreichbar ist …" : error.message;
    button.classList.add("hidden");
    if (awaitingWebUpdate) webUpdateTimer = setTimeout(refreshWebUpdate, 3000);
  }
}

$("#web-update-form").onsubmit = async event => {
  event.preventDefault();
  if (webUpdateSubmitting) return;
  const input = $("#web-update-token");
  const button = $("#web-update-submit");
  webUpdateSubmitting = true;
  button.disabled = true;
  try {
    await api("/api/web-update", {method: "POST", headers: {Authorization: `Bearer ${input.value}`}});
    input.value = "";
    awaitingWebUpdate = true;
    await refreshWebUpdate();
  } catch (error) {
    toast(error.message);
  } finally {
    webUpdateSubmitting = false;
    button.disabled = false;
  }
};

async function loadMaintenance() {
  try {
    const data = await api("/api/maintenance");
    const values = {...data.counts, database_bytes: data.file_sizes.database, wal_bytes: data.file_sizes.wal, free_pages: data.sqlite.freelist_count};
    $("#maintenance-report").innerHTML = Object.entries(values).map(([key,value]) => `<div class="metric-box"><span>${esc(key.replaceAll("_", " "))}</span><strong>${Number(value || 0).toLocaleString()}</strong></div>`).join("");
  } catch (error) { toast(error.message); }
}

document.addEventListener("click", event => {
  const tagSuggestion = event.target.closest("[data-tag-suggestion]");
  if (tagSuggestion) {
    event.preventDefault();
    insertTagSuggestion(tagSuggestion.dataset.tagSuggestion);
    return;
  }
  if (!event.target.closest(".tag-autocomplete")) closeTagSuggestions();
  const tagAction = event.target.closest("[data-tag-action]");
  if (tagAction) {
    $("#tag-context-menu").classList.add("hidden");
    runTagContextAction(tagAction.dataset.tagAction).catch(error => toast(error.message));
    return;
  }
  if (!event.target.closest("#tag-context-menu")) $("#tag-context-menu").classList.add("hidden");
  const tab = event.target.closest("[data-tab]");
  if (tab) showTab(tab.dataset.tab);
  const viewer = event.target.closest("[data-viewer]");
  if (viewer) {
    event.preventDefault();
    if (event.detail === 0) openViewer(Number(viewer.dataset.viewer));
    else if (event.detail === 1) selectPreviewPost(viewer.closest(".post-card"), event.shiftKey);
  }
  const saveTagButton = event.target.closest("[data-save-tag]");
  if (saveTagButton) saveTag(saveTagButton).catch(error => toast(error.message));
  const deleteCategory = event.target.closest("[data-delete-category]");
  if (deleteCategory && confirm("Delete this category?")) api(`/api/categories/${deleteCategory.dataset.deleteCategory}`, {method:"DELETE"}).then(loadCategories).catch(error => toast(error.message));
});

document.addEventListener("dblclick", event => {
  const viewer = event.target.closest("[data-viewer]");
  if (!viewer) return;
  event.preventDefault();
  openViewer(Number(viewer.dataset.viewer));
});

function openPreviewContextMenu(event, cardNode) {
  event.preventDefault();
  const menu = $("#preview-context-menu");
  const postId = Number(cardNode.dataset.postId);
  const button = (action, label, value = "") =>
    `<button type="button" data-action="${action}" data-value="${value}">${esc(label)}</button>`;
  const submenu = (name, label, content) => `<div class="preview-submenu">
    <button type="button" class="preview-submenu-trigger" aria-expanded="false" aria-controls="preview-submenu-${name}">${label}<span aria-hidden="true">▸</span></button>
    <div id="preview-submenu-${name}" class="context-menu preview-submenu-panel hidden">${content}</div>
  </div>`;
  menu.innerHTML = `<div class="context-title">#${postId}</div>
    ${button("save", "Save")}
    ${submenu("category", "Change category", "Loading…")}
    ${button("status", "Reject", "rejected")}
    ${button("status", "High Potential", "potential")}
    ${submenu("score", "Score", Array.from({length: 10}, (_, index) =>
      button("stars", String(index + 1), index + 1)).join(""))}`;
  menu.classList.remove("hidden");
  menu.style.left = `${Math.max(6, Math.min(event.clientX, innerWidth - menu.offsetWidth - 6))}px`;
  menu.style.top = `${Math.max(6, Math.min(event.clientY, innerHeight - menu.offsetHeight - 6))}px`;

  const branches = [...menu.querySelectorAll(".preview-submenu")];
  const options = menu.querySelector("#preview-submenu-category");
  let categoriesRequested = false;
  const loadCategoriesForMenu = async () => {
    if (categoriesRequested) return;
    categoriesRequested = true;
    try {
      const {items} = await api("/api/categories");
      options.innerHTML = items.map(category => button("category_id", category.name, Number(category.id))).join("") || "No categories";
    } catch (error) { options.textContent = error.message; }
    if (!options.classList.contains("hidden")) positionPanel(options.parentElement);
  };
  function positionPanel(branch) {
    const panel = branch.lastElementChild;
    const trigger = branch.firstElementChild.getBoundingClientRect();
    const parent = menu.getBoundingClientRect();
    const width = panel.offsetWidth;
    const right = innerWidth - parent.right;
    const left = parent.left;
    const x = right >= width + 5 || right >= left ? parent.right - 2 : parent.left - width + 2;
    panel.style.left = `${Math.max(6, Math.min(x, innerWidth - width - 6))}px`;
    panel.style.top = `${Math.max(6, Math.min(trigger.top, innerHeight - panel.offsetHeight - 6))}px`;
  }
  const showBranch = active => {
    for (const branch of branches) {
      branch.firstElementChild.setAttribute("aria-expanded", String(branch === active));
      branch.lastElementChild.classList.toggle("hidden", branch !== active);
    }
    if (!active) return;
    positionPanel(active);
    if (active.lastElementChild === options) loadCategoriesForMenu();
  };
  for (const branch of branches) {
    const trigger = branch.firstElementChild;
    const panel = branch.lastElementChild;
    branch.addEventListener("pointerenter", event => {
      if (event.pointerType === "mouse" || event.pointerType === "pen") showBranch(branch);
    });
    trigger.onclick = () => showBranch(branch);
    trigger.onkeydown = event => {
      if (event.key !== "ArrowRight") return;
      event.preventDefault();
      showBranch(branch);
      panel.querySelector("button")?.focus();
    };
    panel.onkeydown = event => {
      if (event.key !== "ArrowLeft") return;
      event.preventDefault();
      showBranch(null);
      trigger.focus();
    };
  }
  for (const child of menu.querySelectorAll(".preview-submenu-trigger")) {
    child.addEventListener("focus", () => {
      for (const branch of branches) {
        if (branch.firstElementChild !== child && !branch.lastElementChild.classList.contains("hidden")) {
          showBranch(null);
          break;
        }
      }
    });
  }
  for (const action of menu.querySelectorAll(":scope > button")) {
    action.addEventListener("pointerenter", () => showBranch(null));
    action.addEventListener("focus", () => showBranch(null));
  }
  menu.onclick = async event => {
    const target = event.target.closest("button[data-action]");
    if (!target || state.previewActionRunning) return;
    menu.classList.add("hidden");
    const {action, value} = target.dataset;
    state.previewActionRunning = true;
    try {
      const endpoint = `/api/posts/${postId}`;
      if (action === "save") {
        await api(`${endpoint}/save`, {method: "POST", body: "{}"});
      } else {
        await api(endpoint, {method: "PATCH", body: JSON.stringify({[action]: action === "status" ? value : Number(value)})});
      }
      if (state.tab === "preview") await refreshPreviewCards();
    } catch (error) { toast(error.message); }
    finally { state.previewActionRunning = false; }
  };
}

document.addEventListener("pointerdown", event => {
  if (!event.target.closest("#preview-context-menu")) $("#preview-context-menu").classList.add("hidden");
});

document.addEventListener("contextmenu", event => {
  const cardNode = event.target.closest("#post-grid .post-card");
  if (cardNode) {
    openPreviewContextMenu(event, cardNode);
    return;
  }
  const row = event.target.closest("[data-tag-row]");
  if (row) openTagContextMenu(event, row);
  else $("#tag-context-menu").classList.add("hidden");
});

$("#preview-apply").onclick = () => savePreviewSettings().then(resetPreview).catch(error => toast(error.message));
$("#preview-search").oninput = scheduleTagSuggestions;
$("#preview-search").onfocus = scheduleTagSuggestions;
$("#preview-search").onclick = scheduleTagSuggestions;
$("#preview-search").onkeydown = event => {
  const popupOpen = !$("#preview-tag-suggestions").classList.contains("hidden") && state.tagSuggestions.length > 0;
  if (popupOpen && event.key === "ArrowDown") {
    event.preventDefault();
    setActiveTagSuggestion(state.tagSuggestionIndex + 1);
  } else if (popupOpen && event.key === "ArrowUp") {
    event.preventDefault();
    setActiveTagSuggestion(state.tagSuggestionIndex - 1);
  } else if (popupOpen && event.key === "Enter") {
    event.preventDefault();
    insertTagSuggestion(state.tagSuggestions[Math.max(0, state.tagSuggestionIndex)]);
  } else if (popupOpen && event.key === "Escape") {
    event.preventDefault();
    closeTagSuggestions();
  } else if (!popupOpen && event.key === "Enter") {
    event.preventDefault();
    savePreviewSettings().then(resetPreview).catch(error => toast(error.message));
  }
};
$("#preview-thumbnail-size").onchange = () => savePreviewSettings().catch(error => toast(error.message));
$("#preview-status-all").onchange = event => {
  previewStatusInputs().forEach(input => { input.checked = event.target.checked; });
  savePreviewSettings().then(resetPreview).catch(error => toast(error.message));
};
previewStatusInputs().forEach(input => input.onchange = () => {
  $("#preview-status-all").checked = previewStatusInputs().every(item => item.checked);
  savePreviewSettings().then(resetPreview).catch(error => toast(error.message));
});
$("#preview-rating-all").onchange = event => {
  previewRatingInputs().forEach(input => { input.checked = event.target.checked; });
  savePreviewSettings().then(resetPreview).catch(error => toast(error.message));
};
previewRatingInputs().forEach(input => input.onchange = () => {
  $("#preview-rating-all").checked = previewRatingInputs().every(item => item.checked);
  savePreviewSettings().then(resetPreview).catch(error => toast(error.message));
});
$("#preview-selection-clear").onclick = clearPreviewSelection;
$("#preview-bulk-apply").onclick = () => applyPreviewBulkStatus($("#preview-bulk-status").value).catch(error => toast(error.message));
$("#preview-bulk-save").onclick = () => savePreviewSelection().catch(error => toast(error.message));
$("#preview-bulk-reject").onclick = () => applyPreviewBulkStatus("rejected").catch(error => toast(error.message));
$("#fetch-source").onchange = updateFetchSourceFields;
$("#fetch-preset").onchange = event => {
  const name = event.target.value;
  $("#fetch-preset-name").value = name;
  $("#fetch-preset-delete").disabled = !name;
  if (name && state.fetchPresets.has(name)) applyFetchPreset(state.fetchPresets.get(name));
};
$("#fetch-preset-save").onclick = () => saveFetchPreset().catch(error => toast(error.message));
$("#fetch-preset-delete").onclick = () => deleteFetchPreset().catch(error => toast(error.message));
$("#tag-load").onclick = loadTags;
$("#maintenance-refresh").onclick = loadMaintenance;
$("#maintenance-checkpoint").onclick = () => api("/api/maintenance/checkpoint", {method:"POST"}).then(() => { toast("WAL checkpoint completed"); loadMaintenance(); }).catch(error => toast(error.message));
$("#fetch-start").onclick = async () => {
  try { renderFetch(await api("/api/fetch", {method:"POST", body:JSON.stringify({preset_name:$("#fetch-preset").value || null, payload:currentFetchPayload()})})); }
  catch (error) { toast(error.message); }
};
$("#fetch-cancel").onclick = () => api("/api/fetch/cancel", {method:"POST"}).then(renderFetch).catch(error => toast(error.message));
$("#schedule-form").onsubmit = async event => { event.preventDefault(); try { applySchedule(await api("/api/scheduler", {method:"PUT", body:JSON.stringify({enabled:$("#schedule-enabled").checked, interval_hours:Number($("#schedule-hours").value), preset_name:$("#schedule-preset").value || null})})); toast("Schedule saved"); } catch(error) { toast(error.message); } };
$("#category-form").onsubmit = async event => { event.preventDefault(); try { await api("/api/categories", {method:"POST", body:JSON.stringify({name:$("#category-name").value, folder_name:$("#category-folder").value || null})}); event.target.reset(); loadCategories(); } catch(error) { toast(error.message); } };
$("#import-scan-form").onsubmit = event => scanImport(event).catch(error => toast(error.message));
$("#import-run-form").onsubmit = event => runImport(event).catch(error => toast(error.message));
$("#import-rows").onchange = updateImportSelection;
$("#import-category").onchange = updateImportSelection;
$("#import-select-all").onchange = event => {
  $$('#import-rows input[type="checkbox"]:not(:disabled)').forEach(input => { input.checked = event.target.checked; });
  updateImportSelection();
};
$("#config-form").onsubmit = async event => { event.preventDefault(); const form = new FormData(event.target); const payload = Object.fromEntries(form.entries()); if (!payload.api_key) delete payload.api_key; payload.request_timeout_seconds = Number(payload.request_timeout_seconds); payload.request_min_interval_seconds = Number(payload.request_min_interval_seconds); try { await api("/api/settings", {method:"PATCH", body:JSON.stringify(payload)}); toast("Configuration saved"); } catch(error) { toast(error.message); } };
$("#slideshow-start").onclick = () => startSlideshow().catch(error => toast(error.message));
$("#slideshow-pause").onclick = pauseSlideshow;
$("#slideshow-next").onclick = () => slideshowNext().catch(error => toast(error.message));
$("#slideshow-previous").onclick = slideshowPrevious;
$("#slideshow-open-viewer").onclick = openSlideshowPostInViewer;
$("#slideshow-info").onclick = toggleSlideshowInfo;
$("#slideshow-fullscreen").onclick = () => toggleSlideshowFullscreen().catch(error => toast(error.message));
$("#slideshow-fullscreen-exit").onclick = () => toggleSlideshowFullscreen().catch(error => toast(error.message));
$("#slideshow-search").onkeydown = event => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  startSlideshow().catch(error => toast(error.message));
};
$("#slideshow-interval").onchange = () => {
  saveSlideshowSettings();
  if (state.slideshowRunning) scheduleSlideshow();
};
$("#slideshow-mode").onchange = saveSlideshowSettings;
$("#slideshow-stage").onpointerup = event => {
  if (event.pointerType !== "mouse" || event.button !== 0) return;
  event.preventDefault();
  slideshowPrevious();
};
$("#slideshow-stage").oncontextmenu = event => {
  event.preventDefault();
  event.stopPropagation();
  slideshowNext().catch(error => toast(error.message));
};
$("#slideshow-image").onerror = event => {
  const image = event.currentTarget;
  if (image.dataset.fallback && image.src !== new URL(image.dataset.fallback, location.href).href) {
    image.src = image.dataset.fallback;
  } else {
    image.classList.add("hidden");
    $("#slideshow-empty").textContent = "Bild konnte nicht geladen werden";
    $("#slideshow-empty").classList.remove("hidden");
  }
};

new IntersectionObserver(entries => { if (entries[0].isIntersecting) loadMorePosts(); }, {rootMargin:"500px"}).observe($("#preview-sentinel"));
window.addEventListener("popstate", () => { const match = location.pathname.match(/^\/viewer\/(\d+)/); if (match) openViewer(Number(match[1]), false, "select"); else showTab(state.viewerReturnTab); });
function isTypingTarget(target) {
  if (target instanceof HTMLInputElement) {
    return !["button", "checkbox", "color", "radio", "range", "reset", "submit"].includes(target.type);
  }
  return target instanceof HTMLTextAreaElement
    || target instanceof HTMLSelectElement
    || target?.isContentEditable;
}

document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !$("#preview-context-menu").classList.contains("hidden")) {
    $("#preview-context-menu").classList.add("hidden");
    event.preventDefault();
    return;
  }
  if (event.key === "Escape" && !$("#tag-context-menu").classList.contains("hidden")) {
    $("#tag-context-menu").classList.add("hidden");
    return;
  }
  if ($("#viewer").classList.contains("hidden")) {
    if (state.tab === "slideshow" && !isTypingTarget(event.target) && !event.ctrlKey && !event.metaKey && !event.altKey) {
      if (event.key === "Delete") {
        event.preventDefault();
        rejectSlideshowCurrent().catch(error => toast(error.message));
      } else if (event.key === " ") {
        event.preventDefault();
        if (state.slideshowRunning) pauseSlideshow();
        else startSlideshow().catch(error => toast(error.message));
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        slideshowPrevious();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        slideshowNext().catch(error => toast(error.message));
      }
      return;
    }
    if (state.tab !== "preview" || isTypingTarget(event.target) || event.metaKey || event.altKey) return;
    if (event.ctrlKey && event.key.toLowerCase() === "a") {
      event.preventDefault();
      $$("#post-grid .post-card").forEach(cardNode => setPreviewCardSelected(cardNode, true));
      updatePreviewSelectionToolbar();
      return;
    }
    if (event.ctrlKey || !state.selectedPostIds.size) return;
    const key = event.key.toLowerCase();
    let target = null;
    if (key === "h") target = () => applyPreviewBulkStatus("potential");
    else if (key === "n") target = () => applyPreviewBulkStatus("new");
    else if (key === "g") target = () => applyPreviewBulkStatus("saved");
    else if (key === "k") target = () => applyPreviewBulkStatus("already_known");
    else if (event.key === "Delete") target = () => applyPreviewBulkStatus("rejected");
    else if (key === "f") target = savePreviewSelection;
    else if (event.key === "Escape") {
      event.preventDefault();
      clearPreviewSelection();
      return;
    }
    if (target) {
      event.preventDefault();
      target().catch(error => toast(error.message));
    }
    return;
  }
  if (isTypingTarget(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;

  const key = event.key.toLowerCase();
  let target = null;
  if (event.key === "ArrowLeft") target = $("#viewer-prev");
  else if (event.key === "ArrowRight") target = $("#viewer-next");
  else if (event.key === "Escape") target = $("#viewer-back");
  else if (/^[1-5]$/.test(event.key)) target = $(`[data-rating="${event.key}"]`);
  else if (key === "h") target = $('[data-viewer-status="potential"]');
  else if (key === "n") target = $('[data-viewer-status="new"]');
  else if (event.key === "Delete") target = $('[data-viewer-status="rejected"]');
  else if (key === "o") target = $("#viewer-original");
  else if (key === "f") target = $("#viewer-save");

  if (target && !target.disabled) {
    event.preventDefault();
    target.click();
  }
});

bootstrap().then(() => {
  const match = location.pathname.match(/^\/viewer\/(\d+)/);
  if (match) openViewer(Number(match[1]), false); else resetPreview();
}).catch(error => toast(error.message));
setInterval(pollFetch, 1500);
setInterval(() => { if (state.tab === "import") loadImportStatus(); }, 1200);
