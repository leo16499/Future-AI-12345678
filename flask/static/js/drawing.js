// ── State ──────────────────────────────────────────────────────────────
const PALETTE = ['#000000','#ffffff','#ef4444','#f97316','#eab308','#22c55e','#3b82f6','#8b5cf6','#ec4899','#06b6d4'];
const CANVAS_W = 2480, CANVAS_H = 3508; // A4 @ 300dpi feel

let notebook = null;
let currentPageIdx = 0;
let tool = 'pen';
let color = '#000000';
let strokeWidth = 4;
let opacity = 1.0;
let zoom = 1.0;
let undoStack = [];   // per page, indexed
let redoStack = [];

let isDrawing = false;
let lastX = 0, lastY = 0;
let startX = 0, startY = 0;
let shapePreviewData = null;  // ImageData snapshot before shape draw
let currentPath = [];         // points for pen/highlighter
let panStart = null;          // for pan tool

// ── DOM refs ───────────────────────────────────────────────────────────
const canvas = document.getElementById('drawing-canvas');
const ctx = canvas.getContext('2d');
const wrapper = document.getElementById('canvas-wrapper');
const pageList = document.getElementById('page-list');
const nbNameEl = document.getElementById('nb-name');
const zoomLabel = document.getElementById('zoom-label');

// ── Init ───────────────────────────────────────────────────────────────
canvas.width = CANVAS_W;
canvas.height = CANVAS_H;

async function init() {
  const nbs = await api('GET', '/api/notebooks');
  if (nbs.length > 0) {
    await loadNotebook(nbs[0].id);
  } else {
    const nb = await api('POST', '/api/notebooks', { name: 'My Notebook' });
    await loadNotebook(nb.id);
  }
}

async function loadNotebook(id) {
  notebook = await api('GET', `/api/notebooks/${id}`);
  nbNameEl.value = notebook.name;
  undoStack = notebook.pages.map(() => []);
  redoStack = notebook.pages.map(() => []);
  currentPageIdx = 0;
  renderPageList();
  renderCanvas();
}

// ── Page list ──────────────────────────────────────────────────────────
function renderPageList() {
  pageList.innerHTML = '';
  notebook.pages.forEach((page, i) => {
    const div = document.createElement('div');
    div.className = 'page-item' + (i === currentPageIdx ? ' active' : '');
    div.innerHTML = `
      <span class="page-icon">📄</span>
      <span class="page-name" data-idx="${i}">${escHtml(page.name)}</span>
      <button class="btn-del-page" data-idx="${i}" title="Delete page">✕</button>
    `;
    div.addEventListener('click', e => {
      if (e.target.classList.contains('btn-del-page')) return;
      if (e.target.classList.contains('page-name')) {
        startRenaming(e.target, i); return;
      }
      switchPage(i);
    });
    div.querySelector('.btn-del-page').addEventListener('click', () => deletePage(i));
    pageList.appendChild(div);
  });
}

function switchPage(i) {
  savePage();
  currentPageIdx = i;
  renderPageList();
  renderCanvas();
}

function startRenaming(el, i) {
  const inp = document.createElement('input');
  inp.className = 'page-name-input';
  inp.value = notebook.pages[i].name;
  el.replaceWith(inp);
  inp.focus(); inp.select();
  const finish = () => {
    notebook.pages[i].name = inp.value.trim() || notebook.pages[i].name;
    renderPageList();
    autoSave();
  };
  inp.addEventListener('blur', finish);
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') inp.blur(); });
}

function addPage() {
  savePage();
  notebook.pages.push({ id: uid(), name: `Page ${notebook.pages.length + 1}`, strokes: [] });
  undoStack.push([]); redoStack.push([]);
  currentPageIdx = notebook.pages.length - 1;
  renderPageList();
  renderCanvas();
  autoSave();
}

function deletePage(i) {
  if (notebook.pages.length <= 1) return;
  notebook.pages.splice(i, 1);
  undoStack.splice(i, 1); redoStack.splice(i, 1);
  currentPageIdx = Math.min(currentPageIdx, notebook.pages.length - 1);
  renderPageList();
  renderCanvas();
  autoSave();
}

// ── Canvas rendering ───────────────────────────────────────────────────
function renderCanvas() {
  ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  drawGrid();
  const page = notebook.pages[currentPageIdx];
  page.strokes.forEach(drawStroke);
}

function drawGrid() {
  ctx.save();
  ctx.strokeStyle = '#e5e7eb';
  ctx.lineWidth = 1;
  const step = 40;
  for (let x = 0; x <= CANVAS_W; x += step) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, CANVAS_H); ctx.stroke();
  }
  for (let y = 0; y <= CANVAS_H; y += step) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(CANVAS_W, y); ctx.stroke();
  }
  ctx.restore();
}

function drawStroke(stroke) {
  ctx.save();
  ctx.globalAlpha = stroke.opacity ?? 1;
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineWidth = stroke.width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (stroke.tool === 'highlighter') {
    ctx.globalCompositeOperation = 'multiply';
    ctx.globalAlpha = 0.4;
  } else if (stroke.tool === 'eraser') {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.globalAlpha = 1;
  } else {
    ctx.globalCompositeOperation = 'source-over';
  }

  switch (stroke.tool) {
    case 'pen':
    case 'highlighter':
      if (!stroke.points || stroke.points.length < 2) {
        if (stroke.points?.length === 1) {
          ctx.beginPath();
          ctx.arc(stroke.points[0][0], stroke.points[0][1], stroke.width / 2, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }
      ctx.beginPath();
      ctx.moveTo(stroke.points[0][0], stroke.points[0][1]);
      for (let i = 1; i < stroke.points.length - 1; i++) {
        const mx = (stroke.points[i][0] + stroke.points[i+1][0]) / 2;
        const my = (stroke.points[i][1] + stroke.points[i+1][1]) / 2;
        ctx.quadraticCurveTo(stroke.points[i][0], stroke.points[i][1], mx, my);
      }
      ctx.lineTo(stroke.points[stroke.points.length-1][0], stroke.points[stroke.points.length-1][1]);
      ctx.stroke();
      break;

    case 'eraser':
      if (!stroke.points || stroke.points.length < 2) break;
      ctx.lineWidth = stroke.width;
      ctx.beginPath();
      ctx.moveTo(stroke.points[0][0], stroke.points[0][1]);
      for (let i = 1; i < stroke.points.length; i++) {
        ctx.lineTo(stroke.points[i][0], stroke.points[i][1]);
      }
      ctx.stroke();
      break;

    case 'line':
      ctx.beginPath();
      ctx.moveTo(stroke.x1, stroke.y1);
      ctx.lineTo(stroke.x2, stroke.y2);
      ctx.stroke();
      break;

    case 'rect':
      ctx.strokeRect(stroke.x, stroke.y, stroke.w, stroke.h);
      break;

    case 'rect-fill':
      ctx.fillRect(stroke.x, stroke.y, stroke.w, stroke.h);
      break;

    case 'ellipse':
      ctx.beginPath();
      ctx.ellipse(stroke.cx, stroke.cy, Math.abs(stroke.rx), Math.abs(stroke.ry), 0, 0, Math.PI * 2);
      ctx.stroke();
      break;

    case 'ellipse-fill':
      ctx.beginPath();
      ctx.ellipse(stroke.cx, stroke.cy, Math.abs(stroke.rx), Math.abs(stroke.ry), 0, 0, Math.PI * 2);
      ctx.fill();
      break;

    case 'text':
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = stroke.opacity ?? 1;
      ctx.font = `${stroke.fontSize || 24}px 'Segoe UI', sans-serif`;
      ctx.fillText(stroke.text, stroke.x, stroke.y);
      break;
  }
  ctx.restore();
}

// ── Pointer events ─────────────────────────────────────────────────────
function canvasPoint(e) {
  const rect = canvas.getBoundingClientRect();
  const scaleX = CANVAS_W / rect.width;
  const scaleY = CANVAS_H / rect.height;
  const src = e.touches ? e.touches[0] : e;
  return [(src.clientX - rect.left) * scaleX, (src.clientY - rect.top) * scaleY];
}

canvas.addEventListener('pointerdown', onDown, { passive: false });
canvas.addEventListener('pointermove', onMove, { passive: false });
canvas.addEventListener('pointerup', onUp);
canvas.addEventListener('pointercancel', onUp);

function onDown(e) {
  e.preventDefault();
  canvas.setPointerCapture(e.pointerId);
  const [x, y] = canvasPoint(e);
  lastX = startX = x; lastY = startY = y;
  isDrawing = true;

  if (tool === 'pan') {
    panStart = { sx: wrapper.scrollLeft + e.clientX, sy: wrapper.scrollTop + e.clientY };
    return;
  }

  if (tool === 'text') {
    showTextInput(x, y); isDrawing = false; return;
  }

  if (['line', 'rect', 'rect-fill', 'ellipse', 'ellipse-fill'].includes(tool)) {
    shapePreviewData = ctx.getImageData(0, 0, CANVAS_W, CANVAS_H);
    return;
  }

  currentPath = [[x, y]];
  pushUndo();
}

function onMove(e) {
  e.preventDefault();
  if (!isDrawing) return;
  const [x, y] = canvasPoint(e);

  if (tool === 'pan') {
    wrapper.scrollLeft = panStart.sx - e.clientX;
    wrapper.scrollTop = panStart.sy - e.clientY;
    return;
  }

  if (['line', 'rect', 'rect-fill', 'ellipse', 'ellipse-fill'].includes(tool)) {
    ctx.putImageData(shapePreviewData, 0, 0);
    drawShapePreview(startX, startY, x, y);
    lastX = x; lastY = y;
    return;
  }

  currentPath.push([x, y]);
  // Incremental draw for performance
  ctx.save();
  ctx.globalAlpha = tool === 'highlighter' ? 0.4 : (opacity ?? 1);
  ctx.strokeStyle = color;
  ctx.lineWidth = strokeWidth;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (tool === 'highlighter') ctx.globalCompositeOperation = 'multiply';
  if (tool === 'eraser') { ctx.globalCompositeOperation = 'destination-out'; ctx.globalAlpha = 1; }
  ctx.beginPath(); ctx.moveTo(lastX, lastY); ctx.lineTo(x, y); ctx.stroke();
  ctx.restore();
  lastX = x; lastY = y;
}

function onUp(e) {
  if (!isDrawing) return;
  isDrawing = false;
  const [x, y] = canvasPoint(e);

  if (tool === 'pan') { panStart = null; return; }

  if (['line', 'rect', 'rect-fill', 'ellipse', 'ellipse-fill'].includes(tool)) {
    if (shapePreviewData) { ctx.putImageData(shapePreviewData, 0, 0); shapePreviewData = null; }
    const stroke = makeShapeStroke(startX, startY, x, y);
    pushUndo();
    notebook.pages[currentPageIdx].strokes.push(stroke);
    drawStroke(stroke);
    autoSave();
    return;
  }

  if (currentPath.length > 0) {
    notebook.pages[currentPageIdx].strokes.push({
      tool, color, width: strokeWidth, opacity,
      points: currentPath
    });
    currentPath = [];
    autoSave();
  }
}

function drawShapePreview(x1, y1, x2, y2) {
  const stroke = makeShapeStroke(x1, y1, x2, y2);
  drawStroke(stroke);
}

function makeShapeStroke(x1, y1, x2, y2) {
  const base = { tool, color, width: strokeWidth, opacity };
  if (tool === 'line') return { ...base, x1, y1, x2, y2 };
  if (tool === 'rect' || tool === 'rect-fill')
    return { ...base, x: Math.min(x1,x2), y: Math.min(y1,y2), w: Math.abs(x2-x1), h: Math.abs(y2-y1) };
  if (tool === 'ellipse' || tool === 'ellipse-fill')
    return { ...base, cx: (x1+x2)/2, cy: (y1+y2)/2, rx: Math.abs(x2-x1)/2, ry: Math.abs(y2-y1)/2 };
}

// ── Text tool ──────────────────────────────────────────────────────────
function showTextInput(cx, cy) {
  const rect = canvas.getBoundingClientRect();
  const scaleX = rect.width / CANVAS_W;
  const inp = document.createElement('textarea');
  inp.style.cssText = `
    position: fixed;
    left: ${rect.left + cx * scaleX}px;
    top: ${rect.top + cy * (rect.height / CANVAS_H)}px;
    min-width: 180px; min-height: 40px;
    background: rgba(255,255,255,0.95); border: 2px dashed #7c6af7;
    font-size: ${Math.max(10, strokeWidth * 3)}px;
    color: ${color}; padding: 4px 8px; resize: both;
    z-index: 200; border-radius: 4px; outline: none;
    font-family: 'Segoe UI', sans-serif;
  `;
  document.body.appendChild(inp);
  inp.focus();
  const commit = () => {
    const text = inp.value.trim();
    if (text) {
      pushUndo();
      const stroke = {
        tool: 'text', color, width: strokeWidth, opacity,
        text, x: cx, y: cy + strokeWidth * 3,
        fontSize: Math.max(14, strokeWidth * 3)
      };
      notebook.pages[currentPageIdx].strokes.push(stroke);
      renderCanvas();
      autoSave();
    }
    inp.remove();
  };
  inp.addEventListener('blur', commit);
  inp.addEventListener('keydown', e => { if (e.key === 'Escape') { inp.value=''; inp.blur(); } });
}

// ── Undo / Redo ────────────────────────────────────────────────────────
function pushUndo() {
  undoStack[currentPageIdx].push(JSON.stringify(notebook.pages[currentPageIdx].strokes));
  redoStack[currentPageIdx] = [];
  if (undoStack[currentPageIdx].length > 60) undoStack[currentPageIdx].shift();
}

function undo() {
  const stack = undoStack[currentPageIdx];
  if (!stack.length) return;
  redoStack[currentPageIdx].push(JSON.stringify(notebook.pages[currentPageIdx].strokes));
  notebook.pages[currentPageIdx].strokes = JSON.parse(stack.pop());
  renderCanvas(); autoSave();
}

function redo() {
  const stack = redoStack[currentPageIdx];
  if (!stack.length) return;
  undoStack[currentPageIdx].push(JSON.stringify(notebook.pages[currentPageIdx].strokes));
  notebook.pages[currentPageIdx].strokes = JSON.parse(stack.pop());
  renderCanvas(); autoSave();
}

function clearPage() {
  pushUndo();
  notebook.pages[currentPageIdx].strokes = [];
  renderCanvas(); autoSave();
}

// ── Zoom ───────────────────────────────────────────────────────────────
function setZoom(z) {
  zoom = Math.max(0.2, Math.min(4, z));
  const wrap = document.getElementById('canvas-scroll');
  wrap.style.width = (CANVAS_W * zoom) + 'px';
  wrap.style.height = (CANVAS_H * zoom) + 'px';
  canvas.style.width = (CANVAS_W * zoom) + 'px';
  canvas.style.height = (CANVAS_H * zoom) + 'px';
  zoomLabel.textContent = Math.round(zoom * 100) + '%';
}

wrapper.addEventListener('wheel', e => {
  if (e.ctrlKey || e.metaKey) {
    e.preventDefault();
    setZoom(zoom * (e.deltaY < 0 ? 1.1 : 0.9));
  }
}, { passive: false });

// Pinch-to-zoom
let lastPinchDist = null;
wrapper.addEventListener('touchstart', e => {
  if (e.touches.length === 2) lastPinchDist = pinchDist(e);
}, { passive: true });
wrapper.addEventListener('touchmove', e => {
  if (e.touches.length === 2 && lastPinchDist) {
    const d = pinchDist(e);
    setZoom(zoom * d / lastPinchDist);
    lastPinchDist = d;
  }
}, { passive: true });
wrapper.addEventListener('touchend', () => { lastPinchDist = null; });
function pinchDist(e) {
  const dx = e.touches[0].clientX - e.touches[1].clientX;
  const dy = e.touches[0].clientY - e.touches[1].clientY;
  return Math.hypot(dx, dy);
}

// ── Save / Persist ─────────────────────────────────────────────────────
function savePage() { /* strokes are live-updated */ }

let saveTimer = null;
function autoSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    if (!notebook) return;
    notebook.name = nbNameEl.value.trim() || notebook.name;
    await api('PUT', `/api/notebooks/${notebook.id}`, notebook);
  }, 800);
}

nbNameEl.addEventListener('input', autoSave);

// ── Export ─────────────────────────────────────────────────────────────
function exportPNG() {
  const link = document.createElement('a');
  link.download = `${notebook?.name || 'drawing'}-page${currentPageIdx+1}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}

// ── Notebook browser modal ─────────────────────────────────────────────
async function openNbModal() {
  const overlay = document.getElementById('modal-overlay');
  overlay.classList.add('open');
  const list = document.getElementById('nb-list');
  list.innerHTML = '<span style="color:var(--text2)">Loading…</span>';
  const nbs = await api('GET', '/api/notebooks');
  list.innerHTML = '';
  nbs.forEach(nb => {
    const div = document.createElement('div');
    div.className = 'nb-item';
    div.innerHTML = `
      <span class="nb-name">📒 ${escHtml(nb.name)}</span>
      <span class="nb-date">${fmtDate(nb.updated)}</span>
      <button class="btn-del-nb" title="Delete">🗑</button>
    `;
    div.addEventListener('click', async e => {
      if (e.target.classList.contains('btn-del-nb')) {
        if (!confirm(`Delete "${nb.name}"?`)) return;
        await api('DELETE', `/api/notebooks/${nb.id}`);
        div.remove();
        if (notebook?.id === nb.id) await init();
        return;
      }
      closeModal();
      await loadNotebook(nb.id);
    });
    list.appendChild(div);
  });
  if (!nbs.length) list.innerHTML = '<span style="color:var(--text2)">No notebooks yet.</span>';
}
function closeModal() { document.getElementById('modal-overlay').classList.remove('open'); }

// ── Tool setup ─────────────────────────────────────────────────────────
function setTool(t) {
  tool = t;
  document.querySelectorAll('.tool-btn').forEach(b => b.classList.toggle('active', b.dataset.tool === t));
  canvas.className = t === 'eraser' ? 'eraser-cursor' : t === 'pan' ? 'hand-cursor' : '';
}

function setColor(c) {
  color = c;
  document.getElementById('color-btn').style.background = c;
  document.querySelectorAll('.palette-swatch').forEach(s => s.classList.toggle('active', s.dataset.color === c));
}

// ── Keyboard shortcuts ─────────────────────────────────────────────────
document.addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
  if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); undo(); return; }
  if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.shiftKey && e.key === 'z'))) { e.preventDefault(); redo(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key === '+') { e.preventDefault(); setZoom(zoom * 1.2); return; }
  if ((e.ctrlKey || e.metaKey) && e.key === '-') { e.preventDefault(); setZoom(zoom / 1.2); return; }
  if ((e.ctrlKey || e.metaKey) && e.key === '0') { e.preventDefault(); setZoom(1); return; }
  const map = { 'p': 'pen', 'h': 'highlighter', 'e': 'eraser', 'l': 'line', 'r': 'rect', 't': 'text', ' ': 'pan' };
  if (map[e.key]) setTool(map[e.key]);
});

// ── Helpers ────────────────────────────────────────────────────────────
async function api(method, url, body) {
  const opts = { method, headers: { 'Content-Type': 'application/json' } };
  if (body) opts.body = JSON.stringify(body);
  const r = await fetch(url, opts);
  return r.json();
}
function uid() { return Math.random().toString(36).slice(2) + Date.now().toString(36); }
function escHtml(s) { return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
function fmtDate(iso) {
  if (!iso) return '';
  try { return new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso)); }
  catch { return iso.slice(0,16); }
}

// ── Wire up UI ─────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  // Tool buttons
  document.querySelectorAll('.tool-btn[data-tool]').forEach(btn => {
    btn.addEventListener('click', () => setTool(btn.dataset.tool));
  });

  // Palette
  const palette = document.getElementById('color-palette');
  PALETTE.forEach(c => {
    const s = document.createElement('div');
    s.className = 'palette-swatch'; s.dataset.color = c;
    s.style.background = c;
    if (c === '#ffffff') s.style.border = '2px solid #aaa';
    s.addEventListener('click', () => setColor(c));
    palette.appendChild(s);
  });

  // Color picker
  const colorBtn = document.getElementById('color-btn');
  const colorInput = document.getElementById('color-input');
  colorBtn.addEventListener('click', () => colorInput.click());
  colorInput.addEventListener('input', e => setColor(e.target.value));

  // Stroke width
  const strokeSlider = document.getElementById('stroke-slider');
  const strokePreview = document.getElementById('stroke-preview');
  strokeSlider.addEventListener('input', e => {
    strokeWidth = parseInt(e.target.value);
    strokePreview.innerHTML = `<svg width="22" height="22"><circle cx="11" cy="11" r="${Math.min(10,strokeWidth/2)}" fill="${color}"/></svg>`;
  });

  // Opacity
  const opacitySlider = document.getElementById('opacity-slider');
  opacitySlider.addEventListener('input', e => { opacity = parseFloat(e.target.value); });

  // Undo/Redo
  document.getElementById('btn-undo').addEventListener('click', undo);
  document.getElementById('btn-redo').addEventListener('click', redo);
  document.getElementById('btn-clear').addEventListener('click', () => { if (confirm('Clear this page?')) clearPage(); });

  // Zoom
  document.getElementById('btn-zoom-in').addEventListener('click', () => setZoom(zoom * 1.25));
  document.getElementById('btn-zoom-out').addEventListener('click', () => setZoom(zoom / 1.25));
  document.getElementById('btn-zoom-fit').addEventListener('click', () => {
    const fitW = wrapper.clientWidth / CANVAS_W;
    const fitH = wrapper.clientHeight / CANVAS_H;
    setZoom(Math.min(fitW, fitH) * 0.95);
  });

  // Add page
  document.getElementById('btn-add-page').addEventListener('click', addPage);

  // New notebook
  document.getElementById('btn-new-nb').addEventListener('click', async () => {
    const name = prompt('Notebook name:', 'My Notebook');
    if (!name) return;
    const nb = await api('POST', '/api/notebooks', { name });
    await loadNotebook(nb.id);
  });

  // Open notebook
  document.getElementById('btn-open-nb').addEventListener('click', openNbModal);
  document.getElementById('modal-close').addEventListener('click', closeModal);
  document.getElementById('modal-overlay').addEventListener('click', e => {
    if (e.target === e.currentTarget) closeModal();
  });

  // Export
  document.getElementById('btn-export').addEventListener('click', exportPNG);

  // Mobile sidebar toggle
  document.getElementById('btn-menu-toggle').addEventListener('click', () => {
    document.getElementById('sidebar').classList.toggle('open');
  });

  // Initial color + zoom
  setColor('#000000');
  setTool('pen');
  setZoom(0.5);

  init();
});
