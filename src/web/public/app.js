/* GraphMind Dashboard — app.js */
'use strict';

// ── Constants ────────────────────────────────────────────────────
const NODE_COLORS = {
  File:       '#58a6ff',
  Symbol:     '#3fb950',
  Bug:        '#f85149',
  Session:    '#d29922',
  Convention: '#bc8cff',
  Project:    '#1f6feb',
  Concept:    '#79c0ff',
  Action:     '#8b949e',
};
const LAYOUTS = ['breadthfirst', 'concentric', 'circle', 'grid', 'cose'];
let layoutIdx = 0;
const MAX_GRAPH_NODES = 250;   // hard cap to protect browser memory

// ── State ────────────────────────────────────────────────────────
let cy              = null;
let allElements     = { nodes: [], edges: [] };
let activeFilters   = new Set(Object.keys(NODE_COLORS));
let activeProjectId = null;
let activeUserId    = null;   // null = all users
let allProjects     = [];
let graphMode       = 'summary';   // 'summary' | 'full'
let chatHistory     = [];
let chatStreaming    = false;
let archLoaded      = false;

// ── Utility ──────────────────────────────────────────────────────
const $  = id  => document.getElementById(id);
const $$ = sel => document.querySelectorAll(sel);
const esc = s  => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');

function debounce(fn, ms) {
  let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

/** Build query-string from an object, skipping null/undefined */
function qs(params) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v != null && v !== '') p.set(k, v);
  }
  const s = p.toString();
  return s ? '?' + s : '';
}

// ── Markdown renderer ─────────────────────────────────────────────
function renderMarkdown(md) {
  const inline = s => s
    .replace(/`([^`]+)`/g,       (_,c) => `<code>${esc(c)}</code>`)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g,     '<em>$1</em>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank">$1</a>');

  const lines = md.split('\n');
  const out = [];
  let inTable=false, inList=false, inOl=false, inCode=false, codeLang='', codeBuf=[];

  const closeList  = () => { if(inList){out.push('</ul>');inList=false;} if(inOl){out.push('</ol>');inOl=false;} };
  const closeTable = () => { if(inTable){out.push('</tbody></table>');inTable=false;} };

  for (let i=0; i<lines.length; i++) {
    const raw=lines[i], line=raw.trimEnd();
    if (line.startsWith('```')) {
      if (inCode) { out.push(`<pre><code class="lang-${codeLang}">${esc(codeBuf.join('\n'))}</code></pre>`); codeBuf=[]; codeLang=''; inCode=false; }
      else { codeLang=line.slice(3).trim(); inCode=true; }
      continue;
    }
    if (inCode) { codeBuf.push(raw); continue; }
    if (!line.trim()) { closeList(); closeTable(); out.push(''); continue; }
    if (/^---+$/.test(line)) { closeList(); out.push('<hr>'); continue; }
    const hm = line.match(/^(#{1,4})\s+(.*)/);
    if (hm) {
      closeList(); closeTable();
      const lvl=hm[1].length, id=hm[2].toLowerCase().replace(/[^\w]+/g,'-');
      out.push(`<h${lvl} id="${id}">${inline(esc(hm[2]))}</h${lvl}>`); continue;
    }
    if (line.startsWith('|') && line.includes('|')) {
      const cells=line.split('|').slice(1,-1).map(c=>c.trim());
      if (lines[i+1]?.match(/^\|[-| :]+\|$/)) {
        closeList();
        out.push('<table><thead><tr>'+cells.map(c=>`<th>${inline(esc(c))}</th>`).join('')+'</tr></thead><tbody>');
        inTable=true; i++; continue;
      }
      if (inTable) { out.push('<tr>'+cells.map(c=>`<td>${inline(esc(c))}</td>`).join('')+'</tr>'); continue; }
    }
    if (inTable && !line.startsWith('|')) closeTable();
    if (line.match(/^[-*]\s/)) {
      if (!inList) { closeTable(); out.push('<ul>'); inList=true; }
      out.push(`<li>${inline(esc(line.replace(/^[-*]\s/,'')))}</li>`); continue;
    }
    if (line.match(/^\d+\.\s/)) {
      if (!inOl) { closeTable(); out.push('<ol>'); inOl=true; }
      out.push(`<li>${inline(esc(line.replace(/^\d+\.\s/,'')))}</li>`); continue;
    }
    if (inList||inOl) closeList();
    if (line.startsWith('>')) { out.push(`<blockquote>${inline(esc(line.slice(1).trim()))}</blockquote>`); continue; }
    out.push(`<p>${inline(esc(line))}</p>`);
  }
  closeList(); closeTable();
  if (inCode) out.push(`<pre><code>${esc(codeBuf.join('\n'))}</code></pre>`);
  return out.join('\n');
}

// ── Navigation ───────────────────────────────────────────────────
$$('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    $$('.nav-btn').forEach(b => b.classList.remove('active'));
    $$('.panel').forEach(p => { p.classList.remove('active'); p.classList.add('hidden'); });
    btn.classList.add('active');
    const panel = $(`panel-${btn.dataset.panel}`);
    if (panel) { panel.classList.remove('hidden'); panel.classList.add('active'); }
    const p = btn.dataset.panel;
    if (p === 'sessions') loadSessions();
    if (p === 'docs')     loadDocs();
    if (p === 'arch')     { archLoaded = false; loadArch(); }
  });
});

function switchToPanel(name) {
  $$('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.panel === name));
  $$('.panel').forEach(p => { p.classList.remove('active'); p.classList.add('hidden'); });
  const panel = $(`panel-${name}`);
  if (panel) { panel.classList.remove('hidden'); panel.classList.add('active'); }
}

// ── Project + User selectors ─────────────────────────────────────
async function loadProjects() {
  try {
    const res = await fetch('/api/graph/projects');
    allProjects = await res.json();
    if (!allProjects.length) return;
    allProjects.sort((a,b) => b.fileCount - a.fileCount);
    activeProjectId = allProjects[0].projectId;
    renderProjectSelector();
    updateProjectName();
  } catch(e) { console.warn('loadProjects:', e); }
}

function updateProjectName() {
  const proj = allProjects.find(p => p.projectId === activeProjectId);
  const el = $('project-name');
  if (el && proj) el.textContent = proj.name || proj.projectId.slice(0,8);
}

function renderProjectSelector() {
  const container = $('project-selector');
  if (!container) return;
  container.innerHTML = '';

  if (allProjects.length <= 1 && allProjects[0]) {
    const lbl = document.createElement('span');
    lbl.className = 'project-label';
    lbl.textContent = allProjects[0].name || allProjects[0].projectId.slice(0,8);
    container.appendChild(lbl);
    return;
  }

  const sel = document.createElement('select');
  sel.className = 'project-select';
  allProjects.forEach(p => {
    const opt = document.createElement('option');
    opt.value = p.projectId;
    const label = p.name !== p.projectId ? p.name : p.projectId.slice(0,8);
    const counts = [];
    if (p.fileCount)    counts.push(`${p.fileCount}f`);
    if (p.sessionCount) counts.push(`${p.sessionCount}s`);
    opt.textContent = label + (counts.length ? ` (${counts.join(',')})` : '');
    if (p.projectId === activeProjectId) opt.selected = true;
    sel.appendChild(opt);
  });
  sel.addEventListener('change', () => {
    activeProjectId = sel.value;
    updateProjectName();
    loadStats();
    loadGraph();
  });
  container.appendChild(sel);
}

async function loadUsers() {
  const container = $('user-selector');
  if (!container) return;
  container.innerHTML = '';

  try {
    // Load ALL users across all projects — not scoped to active project
    const res   = await fetch('/api/graph/users');
    const users = await res.json();
    if (!users.length) return;

    const sel = document.createElement('select');
    sel.className = 'project-select';
    sel.title     = 'Filter by user';

    const allOpt = document.createElement('option');
    allOpt.value = '';
    allOpt.textContent = '👤 All users';
    sel.appendChild(allOpt);

    users.forEach(u => {
      const opt = document.createElement('option');
      opt.value = u;
      opt.textContent = '👤 ' + u;
      if (u === activeUserId) opt.selected = true;
      sel.appendChild(opt);
    });

    sel.addEventListener('change', () => {
      activeUserId = sel.value || null;
      // User filter applies to sessions panel
      const sessPanel = $('panel-sessions');
      if (sessPanel && sessPanel.classList.contains('active')) loadSessions();
    });

    container.appendChild(sel);
  } catch(e) { console.warn('loadUsers:', e); }
}

// ── Stats ────────────────────────────────────────────────────────
async function loadStats() {
  try {
    const res = await fetch('/api/stats');
    const { nodes, relationships } = await res.json();
    $('stat-files').textContent    = nodes.File    ?? 0;
    $('stat-symbols').textContent  = nodes.Symbol  ?? 0;
    $('stat-sessions').textContent = nodes.Session ?? 0;
    $('stat-calls').textContent    = relationships?.CALLS ?? 0;
  } catch {}
}

// ── Graph ─────────────────────────────────────────────────────────
async function loadGraph() {
  const cyEl = $('cy');
  if (cyEl) cyEl.style.opacity = '0.4';
  try {
    // First fetch with current mode
    let params = { projectId: activeProjectId, summary: graphMode === 'summary' ? '1' : '0' };
    let res    = await fetch('/api/graph' + qs(params));
    let data   = await res.json();

    // Auto-upgrade: if summary returned very few nodes, fetch full automatically
    if (graphMode === 'summary' && data.nodes.length < 25) {
      res  = await fetch('/api/graph' + qs({ projectId: activeProjectId, summary: '0' }));
      data = await res.json();
      // Don't change graphMode state — this is auto only
    }

    allElements = data;
    renderGraph(data);
    buildFilterChips(data.nodes);
  } catch(err) { console.error('Graph load failed', err); }
  finally { if (cyEl) cyEl.style.opacity = '1'; }
}

// Cycle through layouts
$('btn-layout')?.addEventListener('click', () => {
  if (!cy) return;
  layoutIdx = (layoutIdx + 1) % LAYOUTS.length;
  const name = LAYOUTS[layoutIdx];
  $('btn-layout').textContent = `⊹ ${name}`;
  const opts = chooseLayoutByName(name, cy.nodes().length, cy.edges().length);
  cy.layout({ ...opts, animate: true, animationDuration: 500 }).run();
});

/** Build layout options for a given name, overriding auto-pick */
function chooseLayoutByName(name, n, e) {
  switch (name) {
    case 'breadthfirst': return { name, directed: false, padding: 50, spacingFactor: 2.0, avoidOverlap: true };
    case 'concentric':   return { name, padding: 55, concentric: nd => nd.degree(), levelWidth: () => 2, minNodeSpacing: 60, avoidOverlap: true };
    case 'circle':       return { name, padding: 60, avoidOverlap: true };
    case 'grid':         return { name, padding: 40, spacingFactor: 1.8, avoidOverlap: true };
    case 'cose': default:return {
      name: 'cose', randomize: true, fit: true, padding: 60, componentSpacing: 120,
      nodeRepulsion: () => 450000, idealEdgeLength: () => 110, edgeElasticity: () => 45,
      gravity: 18, numIter: 2000, initialTemp: 160, coolingFactor: 0.99, minTemp: 1.0,
    };
  }
}

$('btn-graph-mode')?.addEventListener('click', async () => {
  graphMode = graphMode === 'summary' ? 'full' : 'summary';
  $('btn-graph-mode').textContent = graphMode === 'summary' ? '⊛ Summary' : '⊛ Full';
  await loadGraph();
});

$('btn-fit')?.addEventListener('click', () => cy?.fit(undefined, 30));
$('btn-refresh-graph')?.addEventListener('click', loadGraph);

$('graph-search')?.addEventListener('input', debounce(e => {
  if (!cy) return;
  const q = e.target.value.trim().toLowerCase();
  if (!q) { cy.elements().removeClass('highlighted dimmed'); return; }
  cy.batch(() => {
    const matches = cy.nodes().filter(n => (n.data('name') ?? n.data('path') ?? '').toLowerCase().includes(q));
    if (!matches.length) return;
    cy.elements().addClass('dimmed');
    matches.removeClass('dimmed').addClass('highlighted');
    matches.connectedEdges().removeClass('dimmed').addClass('highlighted');
    cy.fit(matches, 80);
  });
}, 250));

function buildFilterChips(nodes) {
  const labels    = [...new Set(nodes.map(n => n.label))].sort();
  const container = $('label-filters');
  container.innerHTML = '';
  labels.forEach(label => {
    const chip = document.createElement('button');
    chip.className = `chip ${activeFilters.has(label) ? 'active' : ''}`;
    chip.style.setProperty('--chip-color', NODE_COLORS[label] ?? '#8b949e');
    chip.textContent = `${label} ${nodes.filter(n => n.label === label).length}`;
    chip.addEventListener('click', () => {
      if (activeFilters.has(label)) activeFilters.delete(label);
      else activeFilters.add(label);
      chip.classList.toggle('active');
      applyFilters();
    });
    container.appendChild(chip);
  });
}

function applyFilters() {
  if (!cy) return;
  cy.batch(() => {
    cy.nodes().forEach(n => n.style('display', activeFilters.has(n.data('label')) ? 'element' : 'none'));
    cy.edges().forEach(e => {
      const hidden = e.source().style('display')==='none' || e.target().style('display')==='none';
      e.style('display', hidden ? 'none' : 'element');
    });
  });
}

function nodeSize(n) { return Math.max(20, Math.min(52, 20 + n.degree() * 2)); }

/** Pick the best non-overlapping Cytoscape layout for the dataset size */
function chooseLayout(nodes, edges) {
  const n = nodes.length;
  const e = edges.length;

  if (n === 0)  return { name: 'grid', padding: 40 };

  // tiny: plain circle
  if (n <= 5)   return { name: 'circle', padding: 80, animate: false, avoidOverlap: true };

  // small: concentric rings ordered by degree — guaranteed no overlaps
  if (n <= 22)  return {
    name: 'concentric', padding: 55, animate: false,
    concentric: nd => nd.degree(), levelWidth: () => 2,
    minNodeSpacing: 60, avoidOverlap: true,
  };

  // no edges → grid is always clean
  if (e === 0)  return {
    name: 'grid', padding: 40, animate: false,
    spacingFactor: 1.9, avoidOverlap: true,
  };

  // medium (with edges): breadthfirst avoids overlaps by construction
  if (n <= 90)  return {
    name: 'breadthfirst', directed: false, padding: 50, animate: false,
    spacingFactor: 2.0, avoidOverlap: true, maximal: false,
  };

  // large: cose with heavy repulsion to spread nodes apart
  return {
    name: 'cose', animate: false, randomize: true, fit: true,
    padding: 60, componentSpacing: 120,
    nodeRepulsion:    () => 450000,
    idealEdgeLength:  () => 110,
    edgeElasticity:   () => 45,
    gravity: 18, numIter: 2000,
    initialTemp: 160, coolingFactor: 0.99, minTemp: 1.0,
  };
}

function renderGraph({ nodes, edges }) {
  // ── Memory cap: trim to MAX_GRAPH_NODES, prioritise high-degree nodes ──
  let cappedNodes = nodes;
  let cappedEdges = edges;
  let wasCapped   = false;
  if (nodes.length > MAX_GRAPH_NODES) {
    wasCapped   = true;
    // Count each node's edge degree in the raw data
    const degMap = new Map();
    for (const e of edges) {
      degMap.set(e.from, (degMap.get(e.from) ?? 0) + 1);
      degMap.set(e.to,   (degMap.get(e.to)   ?? 0) + 1);
    }
    cappedNodes = [...nodes]
      .sort((a, b) => (degMap.get(b.id) ?? 0) - (degMap.get(a.id) ?? 0))
      .slice(0, MAX_GRAPH_NODES);
    const keepIds = new Set(cappedNodes.map(n => n.id));
    cappedEdges = edges.filter(e => keepIds.has(e.from) && keepIds.has(e.to));
  }

  const elements = [
    ...cappedNodes.map(n => ({ data: { id: n.id, label: n.label, name: n.data.name ?? n.data.path ?? n.id, ...n.data } })),
    ...cappedEdges.map(e => ({ data: { id: e.id, source: e.from, target: e.to, label: e.type } })),
  ];

  // ── Destroy previous instance cleanly ──
  if (cy) { try { cy.destroy(); } catch(_){} cy = null; }

  // ── Show cap warning ──
  const capWarn = $('graph-cap-warn');
  if (capWarn) {
    capWarn.textContent = wasCapped
      ? `⚠ Showing top ${MAX_GRAPH_NODES} of ${nodes.length} nodes. Use ⊛ Summary or search to drill in.`
      : '';
    capWarn.style.display = wasCapped ? 'block' : 'none';
  }

  const isLarge = cappedNodes.length > 90;

  cy = cytoscape({
    container: $('cy'),
    elements,
    style: [
      { selector: 'node', style: {
          'background-color': nd => NODE_COLORS[nd.data('label')] ?? '#8b949e',
          'label': nd => {
            const raw = nd.data('name') || nd.data('path') || '';
            const s   = raw.replace(/\\/g, '/').split('/').pop() || raw;
            return s.length > 28 ? s.slice(0, 26) + '…' : s;
          },
          'color': '#c9d1d9', 'font-size': 9,
          'text-valign': 'bottom', 'text-margin-y': 6,
          'text-wrap': 'ellipsis', 'text-max-width': 90,
          'min-zoomed-font-size': 7,   // hide labels when zoomed way out
          'width':  nd => nodeSize(nd), 'height': nd => nodeSize(nd),
          'border-width': 1.5,
          'border-color': nd => NODE_COLORS[nd.data('label')] ?? '#8b949e',
          'border-opacity': 0.4,
          'z-compound-depth': 'orphan',
      }},
      { selector: 'node:selected',    style: { 'border-width': 4, 'border-opacity': 1, 'z-index': 10 } },
      { selector: 'node.highlighted', style: { 'border-width': 3, 'border-color': '#f0c040', 'border-opacity': 1, 'z-index': 9 } },
      { selector: 'node.dimmed',      style: { 'opacity': 0.15 } },
      { selector: 'node.expanded',    style: { 'border-color': '#3fb950', 'border-width': 2, 'border-opacity': 0.8 } },
      { selector: 'node.blast-source',style: { 'border-color': '#f85149', 'border-width': 4, 'border-opacity': 1 } },
      { selector: 'node.blast-hit',   style: { 'border-color': '#d29922', 'border-width': 3, 'background-color': '#d29922' } },
      { selector: 'edge', style: {
          'width': isLarge ? 0.8 : 1.2,
          'line-color': '#21262d', 'target-arrow-color': '#21262d',
          'target-arrow-shape': 'triangle', 'curve-style': 'bezier',
          'opacity': isLarge ? 0.45 : 0.6,
          // no label by default — shown only on highlight
      }},
      { selector: 'edge.highlighted', style: {
          'line-color': '#f0c040', 'target-arrow-color': '#f0c040',
          'opacity': 1, 'width': 2,
          'label': e => e.data('label'),
          'font-size': 8, 'color': '#8b949e',
          'text-background-color': '#0d1117', 'text-background-opacity': 0.85,
          'text-background-padding': 2,
      }},
      { selector: 'edge.dimmed', style: { 'opacity': 0.05 } },
    ],
    layout: chooseLayout(cappedNodes, cappedEdges),
    wheelSensitivity: 0.25,
    minZoom: 0.05,
    maxZoom: 4,
  });

  cy.on('tap', 'node', evt => {
    const node = evt.target;
    cy.elements().removeClass('highlighted dimmed');
    const hood = node.closedNeighborhood();
    hood.addClass('highlighted');
    cy.elements().not(hood).addClass('dimmed');
    showNodeDetail(node.data(), node.id());
  });

  cy.on('tap', evt => {
    if (evt.target === cy) {
      cy.elements().removeClass('highlighted dimmed blast-hit blast-source');
      hideNodeDetail();
    }
  });

  // Hover tooltip
  let tipEl = null;
  cy.on('mouseover', 'node', evt => {
    const d = evt.target.data(), pos = evt.renderedPosition;
    if (!tipEl) { tipEl = document.createElement('div'); tipEl.className = 'cy-tooltip'; $('cy').appendChild(tipEl); }
    const desc = d.description ? `<br><em>${d.description.slice(0,80)}</em>` : '';
    const tok  = d.tokenCount  ? ` · ${d.tokenCount}tok` : '';
    tipEl.innerHTML = `<strong>${d.label??''}</strong>${tok}<br>${d.name??d.path??''}${desc}`;
    tipEl.style.left = (pos.x+12)+'px'; tipEl.style.top = (pos.y-10)+'px'; tipEl.style.display='block';
  });
  cy.on('mouseout', 'node', () => { if(tipEl) tipEl.style.display='none'; });
  cy.on('pan zoom',          () => { if(tipEl) tipEl.style.display='none'; });
}

// ── Node detail ───────────────────────────────────────────────────
function showNodeDetail(data, elementId) {
  const badge  = $('detail-label-badge');
  const title  = $('detail-title');
  const props  = $('detail-props');
  const actions= $('detail-actions');

  badge.textContent = data.label ?? '';
  badge.style.setProperty('--badge-color', NODE_COLORS[data.label] ?? '#8b949e');
  title.textContent = data.name ?? data.path ?? data.id;
  props.innerHTML = actions.innerHTML = '';

  const skip  = new Set(['id','name','label','embedding']);
  const order = ['path','type','description','tokenCount','language','line','signature'];
  const shown = new Set();

  const addProp = (k, v) => {
    if (shown.has(k)||skip.has(k)||v==null||v==='') return;
    shown.add(k);
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = k;
    const full = String(v);
    if (full.length > 200) {
      dd.textContent = full.slice(0,200);
      const tog = document.createElement('span');
      tog.className='expand-toggle'; tog.textContent=' … more';
      tog.onclick = () => {
        const exp = dd.classList.toggle('expanded');
        dd.textContent = exp ? full : full.slice(0,200);
        tog.textContent = exp ? ' less' : ' … more';
        dd.appendChild(tog);
      };
      dd.appendChild(tog);
    } else { dd.textContent = full; }
    props.appendChild(dt); props.appendChild(dd);
  };

  order.forEach(k => { if(data[k]!=null) addProp(k,data[k]); });
  Object.entries(data).forEach(([k,v]) => addProp(k,v));

  // Expand neighbours button
  if (elementId) {
    const btnExp = document.createElement('button');
    btnExp.className = 'action-btn-sm';
    btnExp.textContent = '⊕ Expand neighbours';
    btnExp.onclick = () => expandNode(elementId, btnExp);
    actions.appendChild(btnExp);
  }

  // Blast radius for File nodes
  if (data.label === 'File' && data.path) {
    const btn = document.createElement('button');
    btn.className = 'action-btn-sm';
    btn.textContent = '⚡ Blast Radius';
    btn.onclick = () => showBlastRadius(data.path, btn);
    actions.appendChild(btn);
  }

  $('node-detail').classList.remove('hidden');
}

async function expandNode(elementId, btn) {
  btn.disabled = true; btn.textContent = '⊕ Loading…';
  try {
    const res = await fetch(`/api/graph/expand/${encodeURIComponent(elementId)}`);
    const { nodes, edges } = await res.json();
    if (!cy) return;

    const parentNode = cy.getElementById(elementId);
    const pos        = parentNode.position();
    let added = 0;

    cy.batch(() => {
      // Place each new node in a radial ring around the parent —
      // no full re-layout needed, so existing nodes don't jump
      nodes.forEach((n, i) => {
        if (cy.getElementById(n.id).length) return;   // already present
        const angle = (2 * Math.PI * i) / Math.max(nodes.length, 1);
        const r     = 160 + Math.floor(i / 10) * 90;  // spiral if many nodes
        cy.add({
          data: { id: n.id, label: n.label, name: n.data.name ?? n.data.path ?? n.id, ...n.data },
          position: { x: pos.x + r * Math.cos(angle), y: pos.y + r * Math.sin(angle) },
        });
        added++;
      });
      edges.forEach(e => {
        if (!cy.getElementById(e.id).length) {
          cy.add({ data: { id: e.id, source: e.from, target: e.to, label: e.type } });
        }
      });
    });

    // Mark parent as expanded
    parentNode.addClass('expanded');
    btn.textContent = added > 0 ? `⊕ ${added} added` : '⊕ Already loaded';
  } catch(err) {
    console.error('expandNode:', err);
    btn.textContent = '⊕ Error';
  }
  finally { btn.disabled = false; }
}

async function showBlastRadius(filePath, btn) {
  const orig = btn.textContent; btn.disabled = true; btn.textContent = '⚡ Loading…';
  try {
    const res  = await fetch('/api/search/blast-radius' + qs({ path: filePath, projectId: activeProjectId }));
    const deps = await res.json();
    btn.textContent = `⚡ ${deps.length} dependant${deps.length!==1?'s':''}`;
    if (cy && deps.length) {
      cy.elements().removeClass('blast-hit blast-source');
      deps.forEach(p => cy.nodes().filter(n=>n.data('path')===p).addClass('blast-hit'));
      cy.nodes().filter(n=>n.data('path')===filePath).addClass('blast-source');
    }
  } catch { btn.textContent = orig; }
  finally { btn.disabled = false; }
}

function hideNodeDetail() { $('node-detail').classList.add('hidden'); }

$('btn-close-detail')?.addEventListener('click', () => {
  hideNodeDetail();
  cy?.elements().removeClass('highlighted dimmed blast-hit blast-source');
});

// ── Search panel ──────────────────────────────────────────────────
$('btn-search')?.addEventListener('click', doSearch);
$('search-input')?.addEventListener('keydown', e => { if(e.key==='Enter') doSearch(); });

async function doSearch() {
  const q = $('search-input').value.trim();
  if (!q) return;
  const wantFiles   = $('sf-files')?.checked   !== false;
  const wantSymbols = $('sf-symbols')?.checked !== false;
  const container   = $('search-results');
  container.innerHTML = '<p class="muted">Searching…</p>';
  try {
    const res = await fetch('/api/search' + qs({ q, projectId: activeProjectId }));
    const { files=[], symbols=[] } = await res.json();
    container.innerHTML = '';
    let total = 0;

    if (wantFiles && files.length) {
      total += files.length;
      const sec = document.createElement('div');
      sec.className = 'search-section';
      sec.innerHTML = `<h3>Files <span class="count">${files.length}</span></h3>`;
      files.forEach(f => {
        const div = document.createElement('div'); div.className = 'search-result';
        const score   = Math.round((f.score??0)*100);
        const relPath = f.path.replace(/\\/g,'/').split('/').slice(-3).join('/');
        div.innerHTML = `
          <div class="result-header">
            <span class="result-badge file">File</span>
            <span class="result-score">${score}%</span>
          </div>
          <div class="result-path" title="${esc(f.path)}">${esc(relPath)}</div>
          ${f.description ? `<div class="result-desc">${esc(f.description)}</div>` : ''}
          <div class="result-meta">${f.language??''} · ${f.tokenCount??0} tokens</div>`;
        div.addEventListener('click', () => highlightNodeByPath(f.path));
        sec.appendChild(div);
      });
      container.appendChild(sec);
    }

    if (wantSymbols && symbols.length) {
      total += symbols.length;
      const sec = document.createElement('div'); sec.className = 'search-section';
      sec.innerHTML = `<h3>Symbols <span class="count">${symbols.length}</span></h3>`;
      symbols.forEach(s => {
        const div = document.createElement('div'); div.className = 'search-result';
        const score = Math.round((s.score??0)*100);
        div.innerHTML = `
          <div class="result-header">
            <span class="result-badge symbol">${s.type??'symbol'}</span>
            <span class="result-score">${score}%</span>
          </div>
          <div class="result-path">${esc(s.name)}</div>
          <div class="result-desc">${esc(s.filePath?.split(/[/\\]/).slice(-2).join('/')??'')}</div>`;
        div.addEventListener('click', () => highlightNodeByName(s.name));
        sec.appendChild(div);
      });
      container.appendChild(sec);
    }

    if (!total) container.innerHTML = '<p class="muted">No results found.</p>';
  } catch(err) { container.innerHTML = `<p class="error">Search failed: ${esc(String(err))}</p>`; }
}

function highlightNodeByPath(path) {
  if (!cy) return;
  switchToPanel('graph');
  cy.batch(() => {
    const matches = cy.nodes().filter(n => n.data('path')===path || n.data('name')===path);
    if (!matches.length) return;
    cy.elements().addClass('dimmed');
    matches.removeClass('dimmed').addClass('highlighted');
    matches.connectedEdges().removeClass('dimmed').addClass('highlighted');
    cy.fit(matches, 100);
    if (matches.length===1) showNodeDetail(matches[0].data(), matches[0].id());
  });
}

function highlightNodeByName(name) {
  if (!cy) return;
  switchToPanel('graph');
  const matches = cy.nodes().filter(n => n.data('name')===name);
  if (matches.length) {
    cy.batch(() => {
      cy.elements().addClass('dimmed');
      matches.removeClass('dimmed').addClass('highlighted');
      matches.connectedEdges().removeClass('dimmed').addClass('highlighted');
      cy.fit(matches, 100);
      if (matches.length===1) showNodeDetail(matches[0].data(), matches[0].id());
    });
  }
}

// ── Architecture panel ────────────────────────────────────────────
async function loadArch() {
  if (archLoaded) return;
  archLoaded = true;
  const content = $('arch-content');
  content.innerHTML = '<p class="muted">Loading…</p>';
  try {
    const res  = await fetch('/api/docs/arch' + qs({ projectId: activeProjectId }));
    const data = await res.json();
    content.innerHTML = data.exists && data.content
      ? renderMarkdown(data.content)
      : `<div class="docs-empty"><p>No architecture document yet.</p><p>Click <strong>⚡ Generate</strong> to analyse the codebase.</p></div>`;
  } catch { content.innerHTML = '<p class="error">Failed to load.</p>'; archLoaded = false; }
}

$('btn-gen-arch')?.addEventListener('click', () => {
  archLoaded = false;
  startGenerateStream('arch', $('arch-log'), () => { archLoaded=false; loadArch(); });
});

// ── Docs panel ────────────────────────────────────────────────────
async function loadDocs() { await loadReportDoc(); await loadWikiTabs(); }

async function loadReportDoc() {
  setActiveDocTab('report');
  const content = $('docs-content');
  content.innerHTML = '<p class="muted">Loading…</p>';
  try {
    const res  = await fetch('/api/docs/report' + qs({ projectId: activeProjectId }));
    const data = await res.json();
    content.innerHTML = data.exists && data.content
      ? renderMarkdown(data.content)
      : `<div class="docs-empty"><p>No report yet. Click <strong>⚡ Generate All</strong>.</p></div>`;
  } catch { content.innerHTML = '<p class="error">Failed to load.</p>'; }
}

async function loadWikiTabs() {
  const container = $('wiki-tab-list'); container.innerHTML = '';
  try {
    const res  = await fetch('/api/docs/wiki' + qs({ projectId: activeProjectId }));
    const data = await res.json();
    if (!data.exists || !data.pages.length) return;
    data.pages.forEach(p => {
      const btn = document.createElement('button');
      btn.className = 'tab-btn'; btn.dataset.doc = 'wiki:'+p.name;
      btn.innerHTML = `📑 ${p.name.replace(/-/g,' ')}`;
      btn.addEventListener('click', () => loadWikiPage(p.name, btn));
      container.appendChild(btn);
    });
  } catch {}
}

async function loadWikiPage(name, btn) {
  setActiveDocTab('wiki:'+name);
  const content = $('docs-content');
  content.innerHTML = '<p class="muted">Loading…</p>';
  try {
    const res  = await fetch(`/api/docs/wiki/${encodeURIComponent(name)}` + qs({ projectId: activeProjectId }));
    const data = await res.json();
    content.innerHTML = renderMarkdown(data.content);
    content.scrollTop = 0;
  } catch { content.innerHTML = '<p class="error">Failed to load page.</p>'; }
}

function setActiveDocTab(key) {
  $$('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.doc === key));
}

document.querySelector('.tab-btn[data-doc="report"]')
  ?.addEventListener('click', () => loadReportDoc());

// ── Generate stream helper ────────────────────────────────────────
function startGenerateStream(type, logEl, onDone) {
  logEl.innerHTML = ''; logEl.classList.remove('hidden');
  const allBtns = $$('.action-btn, .action-btn-sm');
  allBtns.forEach(b => { b.disabled = true; });

  const url = '/api/docs/generate-stream' + qs({ type, projectId: activeProjectId });
  const es  = new EventSource(url);
  es.onmessage = e => {
    const { msg, done } = JSON.parse(e.data);
    if (msg) { const line=document.createElement('div'); line.textContent=msg; logEl.appendChild(line); logEl.scrollTop=logEl.scrollHeight; }
    if (done) {
      es.close(); allBtns.forEach(b=>{b.disabled=false;});
      if (onDone) onDone();
      setTimeout(() => logEl.classList.add('hidden'), 4000);
    }
  };
  es.onerror = () => {
    es.close(); allBtns.forEach(b=>{b.disabled=false;});
    const line=document.createElement('div'); line.style.color='var(--danger)';
    line.textContent='Generation failed — check server logs.'; logEl.appendChild(line);
  };
}

$('btn-gen-report')?.addEventListener('click', () => startGenerateStream('report', $('docs-log'), () => loadReportDoc()));
$('btn-gen-wiki')?.addEventListener('click',   () => startGenerateStream('wiki',   $('docs-log'), () => loadWikiTabs()));
$('btn-gen-both')?.addEventListener('click',   () => startGenerateStream('both',   $('docs-log'), () => { loadWikiTabs(); loadReportDoc(); }));

// ── Sessions panel ────────────────────────────────────────────────
async function loadSessions() {
  const list = $('session-list');
  list.innerHTML = '<p class="muted">Loading…</p>';
  try {
    // Only scope to project if it is known to have sessions —
    // otherwise fall back to showing all sessions across all projects.
    const proj = allProjects.find(p => p.projectId === activeProjectId);
    const sessionProjectId = (proj && proj.sessionCount > 0) ? activeProjectId : null;

    const res      = await fetch('/api/sessions' + qs({ projectId: sessionProjectId, userId: activeUserId }));
    const sessions = await res.json();
    list.innerHTML = '';

    // Header tells the user which scope is active
    const scopeNote = document.createElement('p');
    scopeNote.className = 'muted';
    scopeNote.style.fontSize = '11px';
    scopeNote.style.marginBottom = '8px';
    if (sessionProjectId) {
      scopeNote.textContent = `Showing sessions for: ${proj?.name || sessionProjectId.slice(0,8)}`;
    } else if (activeUserId) {
      scopeNote.textContent = `Showing all sessions · user: ${activeUserId}`;
    } else {
      scopeNote.textContent = 'Showing all sessions across all projects';
    }
    list.appendChild(scopeNote);

    if (!sessions.length) {
      const p = document.createElement('p'); p.className = 'muted';
      p.textContent = 'No sessions found.';
      list.appendChild(p);
      return;
    }

    sessions.forEach(s => {
      const card    = document.createElement('div'); card.className = 'session-card';
      const startMs = typeof s.startedAt   === 'object' ? (s.startedAt.low    ?? 0) : (s.startedAt    ?? 0);
      const endMs   = typeof s.endedAt     === 'object' ? (s.endedAt.low      ?? 0) : (s.endedAt      ?? 0);
      const tokens  = typeof s.totalTokens === 'object' ? (s.totalTokens.low  ?? 0) : (s.totalTokens  ?? 0);
      const start   = new Date(startMs).toLocaleString();
      const status  = endMs ? 'Ended ' + new Date(endMs).toLocaleTimeString() : 'Active';
      const projName = allProjects.find(p => p.projectId === s.projectId)?.name
                       || s.projectId?.slice(0, 8) || '?';
      card.innerHTML = `
        <div class="session-meta">
          <span class="session-id">${s.id.slice(0, 8)}…</span>
          <span class="session-tokens">~${Number(tokens).toLocaleString()} tokens</span>
        </div>
        <div class="session-time">${start} · ${s.summary || status}</div>
        <div class="session-time" style="color:var(--accent2)">👤 ${s.userId || '?'} · 📁 ${projName}</div>`;
      card.addEventListener('click', () => loadSessionActions(s.id, s.projectId, start));
      list.appendChild(card);
    });
  } catch(e) { console.error('Sessions:', e); list.innerHTML = `<p class="error">Failed to load sessions: ${esc(String(e))}</p>`; }
}

async function loadSessionActions(sessionId, sessionProjectId, label) {
  try {
    const res = await fetch(`/api/sessions/${sessionId}/actions` + qs({ projectId: sessionProjectId }));
    const actions   = await res.json();
    const container = $('session-actions');
    const title     = $('session-actions-title');
    const timeline  = $('actions-timeline');

    title.textContent = `Session ${sessionId.slice(0,8)} — ${label}`;
    timeline.innerHTML = ''; container.classList.remove('hidden');

    if (!actions.length) { timeline.innerHTML = '<p class="muted">No actions logged.</p>'; return; }

    actions.forEach(a => {
      const item = document.createElement('div'); item.className = 'action-item';
      const ts   = new Date(typeof a.timestamp==='object'?(a.timestamp.low??0):(a.timestamp??0));
      item.innerHTML = `
        <div class="action-tool">${a.tool??a.type} · ${ts.toLocaleTimeString()}</div>
        <div class="action-input">${esc((a.input??'').slice(0,300))}</div>
        <div class="action-tokens">~${a.tokenEstimate??0} tokens</div>`;
      timeline.appendChild(item);
    });
  } catch {}
}

// ── AI Chat panel ─────────────────────────────────────────────────
const chatMessages = $('chat-messages');
const chatInput    = $('chat-input');
const btnSend      = $('btn-chat-send');

function appendChatBubble(role, text, streaming=false) {
  const wrap = document.createElement('div');
  wrap.className = `chat-msg ${role}${streaming?' streaming':''}`;
  const bubble = document.createElement('div'); bubble.className = 'chat-bubble';
  bubble.innerHTML = role==='assistant' ? renderMarkdown(text) : esc(text);
  wrap.appendChild(bubble);
  chatMessages.appendChild(wrap);
  chatMessages.scrollTop = chatMessages.scrollHeight;
  return bubble;
}

async function sendChat() {
  if (chatStreaming) return;
  const text = chatInput.value.trim();
  if (!text) return;
  chatInput.value = ''; chatInput.style.height = '';
  chatStreaming = true; btnSend.disabled = true; btnSend.textContent = '…';

  appendChatBubble('user', text);
  chatHistory.push({ role:'user', content:text });

  const params = new URLSearchParams({
    message:   text,
    history:   JSON.stringify(chatHistory.slice(-10)),
    projectId: activeProjectId ?? '',
  });

  const bubble = appendChatBubble('assistant', '', true);
  let accumulated = '';

  try {
    const es = new EventSource(`/api/chat/stream?${params}`);
    es.onmessage = e => {
      const { text: chunk, done, error } = JSON.parse(e.data);
      if (error) { bubble.innerHTML=`<span class="error">${esc(error)}</span>`; bubble.parentElement?.classList.remove('streaming'); es.close(); cleanup(); return; }
      if (chunk) { accumulated += chunk; bubble.innerHTML = renderMarkdown(accumulated); chatMessages.scrollTop = chatMessages.scrollHeight; }
      if (done)  { bubble.parentElement?.classList.remove('streaming'); chatHistory.push({role:'assistant',content:accumulated}); es.close(); cleanup(); }
    };
    es.onerror = () => {
      bubble.parentElement?.classList.remove('streaming');
      if (!accumulated) bubble.innerHTML = '<span class="error">Connection error — is Neo4j + ANTHROPIC_API_KEY set?</span>';
      es.close(); cleanup();
    };
  } catch(err) {
    bubble.parentElement?.classList.remove('streaming');
    bubble.innerHTML = `<span class="error">${esc(String(err))}</span>`;
    cleanup();
  }

  function cleanup() { chatStreaming=false; btnSend.disabled=false; btnSend.textContent='Send'; }
}

btnSend?.addEventListener('click', sendChat);
chatInput?.addEventListener('keydown', e => { if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();sendChat();} });
chatInput?.addEventListener('input', () => { chatInput.style.height='auto'; chatInput.style.height=Math.min(chatInput.scrollHeight,160)+'px'; });

// ── Boot ──────────────────────────────────────────────────────────
(async () => {
  await loadProjects();
  loadUsers();          // global — not project-scoped
  loadStats();
  loadGraph();
  setInterval(loadStats, 30_000);
})();
