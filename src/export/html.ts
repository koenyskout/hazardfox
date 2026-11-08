import type { Project } from '../model/core/types'
import { ICON_RE, iconSvg, stripIcons } from './icons'
import { domainSvg, structureSvg } from './structureImage'
import { KW_OPEN, plainKw } from '../model/lang/text'
import { KW_CLOSE } from '../model/lang/text'
import { buildTables, SECTIONS, type ExportOptions, type Table as Tbl } from './tables'

// Standalone, browsable HTML report: one self-contained file (no network, no libraries). The static HTML reads fine
// without JavaScript; the script adds search, status filter, hover cards on references, "referenced by" lists and diagram zoom.

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const STATUSES = ['draft', 'review', 'approved']
const HEADING_COL: Record<string, string> = { 'Unsafe control actions': 'Unsafe control action', 'Loss scenarios': 'Scenario' }
const LABEL = /[A-Z]+(?:-[A-Z]+)*-\d+(?:\.\d+)*/g
const anchor = (label: string) => 'rec_' + label.replace(/[^A-Za-z0-9]/g, '_')
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

interface Rec { kind: string; title: string; status: string; fields: [string, string][] }

/** Everything the report needs to know about its records, collected before rendering so references can be resolved. */
function collect(tables: Tbl[]) {
  const recs = new Map<string, Rec>()
  const titles = new Map<string, string[]>()
  for (const t of tables) {
    if (t.columns[0] !== 'ID' || t.name === 'Scenario traces') continue
    const st = t.columns.indexOf('Status')
    const hc = Math.max(1, t.columns.indexOf(HEADING_COL[t.name] ?? ''))
    for (const r of t.rows) {
      if (!r[0] || recs.has(r[0])) continue
      recs.set(r[0], { kind: t.name, title: stripIcons(r[hc]), status: st >= 0 ? r[st] : '', fields: t.columns.map((c, i) => [c, stripIcons(plainKw(r[i] ?? ''))] as [string, string]).filter(([c, v], i) => v && i !== 0 && i !== hc && c !== 'Status' && c !== 'Tags') })
      if (r[1]) titles.set(stripIcons(r[1]), [...(titles.get(stripIcons(r[1])) ?? []), r[0]])
    }
  }
  const byTitle = new Map([...titles].filter(([, ids]) => ids.length === 1).map(([k, ids]) => [k, ids[0]]))
  const alias: Record<string, { to: string; title: string }> = Object.assign({}, ...tables.map((t) => t.alias ?? {}))
  return { recs, byTitle, alias }
}

export async function buildHtml(p: Project, o: ExportOptions): Promise<string> {
  const tables = buildTables(p, o, true)
  const { recs, byTitle, alias } = collect(tables)
  const ico = (t: string) => t.replace(ICON_RE, (_, n: string) => `<span class="vi">${iconSvg(n, 14)}</span>`)
  const date = new Date().toISOString().slice(0, 10)
  const used = new Map<string, Set<string>>() // target -> records that mention it
  let current = ''

  const ref = (label0: string, text: string) => {
    const label = alias[label0]?.to ?? label0
    if (label !== current) (used.get(label) ?? used.set(label, new Set()).get(label)!).add(current)
    return `<a class="ref" href="#${anchor(label)}" data-id="${esc(label)}">${esc(text)}</a>`
  }
  // a use of a named condition reads `title(args)`: the title links to its definition
  const defTitles = [...recs].filter(([, r]) => r.kind === 'Definitions' && r.title).sort((x, y) => y[1].title.length - x[1].title.length)
  const defs = (html: string) => defTitles.reduce((h, [id, r]) => h.split(/(<a [^>]*>.*?<\/a>)/).map((part, i) => (i % 2 ? part : part.split(esc(r.title) + '(').join(ref(id, r.title) + '('))).join(''), html)
  /** Text with labels and exact record titles turned into links. */
  const linked = (text: string) => text.split('\n').map((line) => {
    const exact = byTitle.get(line)
    if (exact) return ref(exact, line)
    let out = '', last = 0
    for (const m of line.matchAll(LABEL)) {
      if (!recs.has(m[0]) && !alias[m[0]]) continue
      out += esc(line.slice(last, m.index)) + ref(m[0], m[0])
      last = m.index! + m[0].length
    }
    return ico(defs(out + esc(line.slice(last))))
  }).join('<br>')

  const FORMAL = new Set(['Formal condition', 'Formal context', 'Precondition', 'Postcondition', 'Computed from', 'Holds when'])
  const value = (col: string, v: string) => {
    if (col === 'Tags') return v.split(', ').map((t) => `<span class="tag">${esc(t)}</span>`).join(' ')
    if (col === 'Security' || col === 'Adversarial') return `<span class="flag">● ${esc(v)}</span>`
    if (col === 'Risk') return `<span class="risk r${Number(v) >= 15 ? 'h' : Number(v) >= 8 ? 'm' : 'l'}">${esc(v)}</span>`
    if (FORMAL.has(col)) return v.split('\n').map((line) => `<span class="fm">${line.split(new RegExp(`(${KW_OPEN}[^${KW_CLOSE}]*${KW_CLOSE})`)).map((t) => t[0] === KW_OPEN ? `<b>${esc(t.slice(1, -1))}</b>` : linked(t).replace(/^ +/, (m) => '&nbsp;'.repeat(m.length))).join('')}</span>`).join('<br>')
    return linked(v)
  }

  const seen = new Set<string>()
  const card = (t: Tbl, r: string[]) => {
    const hasId = t.columns[0] === 'ID'
    const st = t.columns.indexOf('Status')
    const status = STATUSES.includes(r[st]) ? r[st] : ''
    const hc = t.columns.indexOf(HEADING_COL[t.name] ?? '')
    const ti = hc >= 0 ? hc : hasId ? 1 : 0
    const id = hasId ? r[0] : ''
    current = id
    const fields = t.columns.map((c, i) => ({ c, v: r[i] ?? '', i })).filter(({ i, v }) => v && i !== ti && !(hasId && i === 0) && i !== st)
    const body = fields.map(({ c, v }) => `<div><dt>${esc(c)}</dt><dd>${value(c, v)}</dd></div>`).join('')
    const aid = id && !seen.has(id) ? (seen.add(id), ` id="${anchor(id)}"`) : ''
    const search = esc(stripIcons([id, ...r].join(' ')).toLowerCase())
    return `<article class="card${status ? ' s-' + status : ''}"${aid} data-status="${status}" data-q="${search}"><header>${ico(/^\uE000[a-z-]+\uE001/.exec(r[ti])?.[0] ?? '')}${id ? `<span class="id">${esc(id)}</span>` : ''}<h3>${esc(stripIcons(r[ti]))}</h3>${status ? `<span class="status">${status}</span>` : ''}</header><dl>${body}</dl>${id ? `<footer class="used">@@USED:${esc(id)}@@</footer>` : ''}</article>`
  }

  const traces = (t: Tbl) => {
    const groups: string[][][] = []
    for (const r of t.rows) { if (r[0] || !groups.length) groups.push([]); groups[groups.length - 1].push(r) }
    return groups.map((g) => {
      current = g[0][0]
      const steps = g.map((r) => `<li><span class="t">${esc(r[1])}</span><div>${r[4] ? `<p>${linked(r[4])}</p>` : ''}${r[2] ? `<p class="ev">${linked(r[2])}</p>` : ''}${r[3] ? `<p class="chg">${linked(r[3])}</p>` : ''}</div></li>`).join('')
      return `<article class="card trace" data-status="" data-q="${esc(g.flat().join(' ').toLowerCase())}"><header><span class="id">${ref(g[0][0], g[0][0])}</span><h3>Trace</h3></header><ol>${steps}</ol></article>`
    }).join('')
  }

  const matrix = (t: Tbl) => `<div class="scroll"><table><thead><tr>${t.columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${t.rows.map((r) => { current = ''; return `<tr data-q="${esc(r.join(' ').toLowerCase())}">${r.map((c) => `<td>${linked(c)}</td>`).join('')}</tr>` }).join('')}</tbody></table></div>`

  const sections = SECTIONS.filter(([k]) => k !== 'summary' && o.sections.includes(k))
  const nav: string[] = []
  const main: string[] = []
  let n = 0
  for (const [key, title] of sections) {
    const ts = tables.filter((t) => t.section === key)
    const img = key === 'structure' ? await structureSvg(p).catch(() => null) : key === 'domain' ? await domainSvg(p).catch(() => null) : null
    if (!ts.length && !img) continue
    n++
    const sub: string[] = []
    let html = ''
    if (img) html += `<figure class="diagram" data-w="${img.width}" data-h="${img.height}"><div class="zoom"><button data-z="-1" title="Zoom out">−</button><button data-z="0" title="Fit">fit</button><button data-z="1" title="Zoom in">+</button></div><div class="scroll">${img.svg}</div></figure>`
    for (const t of ts) {
      const id = `${key}-${slug(t.name)}`
      const isCards = t.columns[0] === 'ID' || t.name === 'Scenario traces'
      if (ts.length > 1 || key === 'step1') sub.push(`<li><a href="#${id}">${esc(t.name)}</a> <small>${t.rows.length}</small></li>`)
      const content = t.name === 'Scenario traces' ? traces(t) : isCards ? t.rows.map((r) => card(t, r)).join('') : matrix(t)
      html += `<section class="sub" id="${id}">${ts.length > 1 || key === 'step1' ? `<h2>${esc(t.name)} <small>${t.rows.length}</small></h2>` : ''}${content}</section>`
    }
    nav.push(`<li><a href="#${key}" data-spy="${key}"><b>${String(n).padStart(2, '0')}</b> ${esc(title)}</a>${sub.length ? `<ul>${sub.join('')}</ul>` : ''}</li>`)
    main.push(`<section class="chapter" id="${key}"><h1><span>${String(n).padStart(2, '0')}</span>${esc(title)}</h1>${html}</section>`)
  }

  const stat = (label: string, kinds: string[]) => `<div><b>${kinds.reduce((a, k) => a + (tables.find((t) => t.name === k)?.rows.length ?? 0), 0)}</b><span>${label}</span></div>`
  const desc = p.meta.description ? p.meta.description.split('\n').map((l) => `<p>${esc(l)}</p>`).join('') : ''
  const hero = `<header class="hero"><p class="eyebrow">STPA / STPA-Sec analysis</p><h1>${esc(p.meta.name)}</h1><p class="meta">${esc([p.meta.author, date].filter(Boolean).join(' · '))}</p>${o.sections.includes('summary') ? desc : ''}${o.sections.includes('summary') ? `<div class="stats">${stat('Losses', ['Losses'])}${stat('Hazards', ['Hazards'])}${stat('Constraints', ['System constraints'])}${stat('UCAs', ['Unsafe control actions'])}${stat('Scenarios', ['Loss scenarios'])}${stat('Requirements', ['Requirements & mitigations'])}</div>` : ''}</header>`

  const data = Object.fromEntries([...recs].map(([id, r]) => [id, { k: r.kind, t: r.title, s: r.status, f: r.fields.slice(0, 5).map(([c, v]) => [c, v.length > (c === 'Holds when' ? 900 : 220) ? v.slice(0, c === 'Holds when' ? 900 : 220) + '…' : v]) }]))
  const body = [hero, ...main].join('\n').replace(/@@USED:([^@]+)@@/g, (_, id: string) => {
    const u = [...(used.get(id) ?? [])].filter((x) => x && recs.has(x))
    return u.length ? `<span class="lbl">Referenced by</span> ${u.map((x) => `<a class="ref" href="#${anchor(x)}" data-id="${esc(x)}">${esc(x)}</a>`).join(' ')}` : ''
  })

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(p.meta.name)} – STPA analysis</title>
<style>${CSS}</style></head>
<body>
<aside id="side"><div class="brand">${esc(p.meta.name)}</div>
<input id="q" type="search" placeholder="Search (/)" aria-label="Search">
<div class="chips" id="chips">${STATUSES.map((s) => `<button class="chip on s-${s}" data-s="${s}">${s}</button>`).join('')}</div>
<nav><ul>${nav.join('')}</ul></nav>
<p class="foot">Generated by HazardFox · ${date}</p></aside>
<main>${body}<p id="none" hidden>Nothing matches.</p></main>
<div id="pop" role="tooltip" hidden></div>
<script type="application/json" id="data">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>
<script>${JS}</script>
</body></html>`
}

const CSS = `
:root{--navy:#1F3A5F;--orange:#E8590C;--muted:#6B7686;--line:#E1E5EA;--text:#1C2430;--bg:#fff;--card:#F9FAFB;--chip:#EEF2F7;--soft:#FFF1E6;--draft:#6B7686;--review:#B7791F;--approved:#2A9D5C;--danger:#C92A2A;--link:#1F3A5F}
@media(prefers-color-scheme:dark){:root{--navy:#9DB8E0;--orange:#FF8A4C;--muted:#9AA6B6;--line:#2B3441;--text:#E6EAF0;--bg:#12161C;--card:#1A2029;--chip:#232B37;--soft:#2A2018;--draft:#9AA6B6;--review:#E0B04A;--approved:#4CC38A;--danger:#FF7A7A;--link:#9DB8E0}}
*{box-sizing:border-box}html{scroll-behavior:smooth}
body{margin:0;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Calibri,sans-serif;color:var(--text);background:var(--bg);display:flex}
a{color:var(--link)}
#side{position:sticky;top:0;height:100vh;width:290px;flex:none;overflow:auto;padding:18px 16px;border-right:1px solid var(--line);background:var(--card)}
.brand{font-weight:700;color:var(--navy);margin-bottom:12px}
#q{width:100%;padding:7px 10px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--text);font:inherit}
.chips{display:flex;gap:6px;margin:10px 0 14px}.chip{border:1px solid var(--line);background:var(--bg);color:var(--muted);border-radius:99px;padding:2px 10px;font:inherit;font-size:12px;cursor:pointer}
.chip.on{color:#fff;border-color:transparent}.chip.on.s-draft{background:var(--draft)}.chip.on.s-review{background:var(--review)}.chip.on.s-approved{background:var(--approved)}
nav ul{list-style:none;margin:0;padding:0}nav>ul>li>a{display:block;padding:5px 8px;border-radius:6px;text-decoration:none;color:var(--text);font-weight:600}
nav b{color:var(--orange);margin-right:4px}nav a.on{background:var(--soft)}nav ul ul{margin:0 0 6px 24px}nav ul ul a{font-size:13px;color:var(--muted);text-decoration:none}nav small{color:var(--muted);font-size:11px}
.foot{color:var(--muted);font-size:12px;margin-top:20px}
main{flex:1;min-width:0;max-width:1000px;padding:0 36px 80px;margin:0 auto}
.hero{padding:48px 0 24px}.eyebrow{color:var(--orange);font-weight:700;letter-spacing:.14em;text-transform:uppercase;font-size:13px;margin:0}
.hero h1{font-size:44px;line-height:1.1;color:var(--navy);margin:6px 0 8px}.meta{color:var(--muted);margin:0 0 18px;padding-bottom:14px;border-bottom:3px solid var(--orange)}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:2px;margin:0 0 18px}.stats div{background:var(--soft);padding:10px 12px}.stats div:nth-child(even){background:var(--chip)}
.stats b{display:block;font-size:30px;line-height:1.1;color:var(--orange)}.stats div:nth-child(even) b{color:var(--navy)}.stats span{font-size:12px;color:var(--muted)}
.chapter{padding-top:28px;scroll-margin-top:8px}.chapter>h1{font-size:28px;color:var(--navy);border-bottom:2px solid var(--orange);padding-bottom:6px;margin:24px 0 18px}.chapter>h1 span{color:var(--orange);margin-right:10px;font-weight:400}
.sub{scroll-margin-top:8px}h2{font-size:18px;color:var(--navy);margin:26px 0 10px}h2::before{content:"";display:inline-block;width:5px;height:16px;background:var(--orange);margin-right:8px;vertical-align:-2px}h2 small{color:var(--muted);font-weight:400;font-size:13px}
.card{background:var(--card);border-left:5px solid #C9D1DB;border-radius:0 8px 8px 0;padding:10px 16px 8px;margin:0 0 12px;scroll-margin-top:12px;break-inside:avoid}
.card.s-draft{border-color:var(--draft)}.card.s-review{border-color:var(--review)}.card.s-approved{border-color:var(--approved)}
.card:target{animation:flash 2.4s ease-out}@keyframes flash{0%,30%{background:var(--soft);box-shadow:0 0 0 3px var(--orange)}100%{box-shadow:0 0 0 0 transparent}}
.fm{white-space:pre-wrap;font-family:ui-monospace,Menlo,monospace;font-size:12px}.card header{display:flex;gap:10px;align-items:baseline}.card h3{margin:0;font-size:16px;color:var(--navy);flex:1}.id{color:var(--orange);font-weight:700;white-space:nowrap}
.status{font-size:12px;font-weight:700}.s-draft .status{color:var(--draft)}.s-review .status{color:var(--review)}.s-approved .status{color:var(--approved)}.status::before{content:"● "}
dl{margin:6px 0 0}dl>div{display:grid;grid-template-columns:150px 1fr;gap:10px;padding:2px 0}dt{font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);padding-top:3px}dd{margin:0}
.vi{display:inline-flex;vertical-align:-2px;margin-right:4px}.card header .vi{align-self:center;margin:0}.tag{background:var(--chip);color:var(--navy);font-size:12px;padding:1px 7px;border-radius:4px}.flag,.rh{color:var(--danger);font-weight:700}.rm{color:var(--review);font-weight:700}.rl{color:var(--approved);font-weight:700}
.used{margin-top:6px;font-size:12px;color:var(--muted)}.used:empty{display:none}.lbl{text-transform:uppercase;letter-spacing:.06em;font-size:11px;font-weight:700;margin-right:6px}
a.ref{text-decoration:none;border-bottom:1px dotted var(--link);color:var(--link)}a.ref:hover{background:var(--chip)}
.trace ol{list-style:none;margin:6px 0 0;padding:0}.trace li{display:grid;grid-template-columns:60px 1fr;gap:8px;padding:5px 0;border-top:1px solid var(--line)}.trace .t{color:var(--orange);font-weight:700}.trace p{margin:0 0 2px}.trace .ev{color:var(--review);font-size:13px}.trace .chg{color:var(--muted);font-size:13px}
.scroll{overflow:auto}table{border-collapse:collapse;width:100%;font-size:14px}th{position:sticky;top:0;background:var(--chip);text-align:left;padding:6px 10px;color:var(--navy)}td{padding:6px 10px;border-top:1px solid var(--line);vertical-align:top}tbody tr:hover{background:var(--card)}
.diagram{margin:0 0 18px;border:1px solid var(--line);border-radius:8px;background:#fff;position:relative}.diagram .scroll{max-height:80vh;padding:8px}.diagram svg{display:block;margin:0 auto}.zoom{position:absolute;right:10px;top:10px;display:flex;gap:4px;z-index:1}.zoom button{border:1px solid var(--line);background:var(--bg);color:var(--text);border-radius:6px;padding:2px 9px;cursor:pointer;font:inherit}
#pop{position:absolute;z-index:50;width:330px;max-width:calc(100vw - 20px);background:var(--bg);border:1px solid var(--line);border-top:4px solid var(--orange);border-radius:8px;box-shadow:0 8px 28px rgba(0,0,0,.22);padding:10px 14px;font-size:13px;pointer-events:none}
#pop .k{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted)}#pop h4{margin:2px 0 6px;color:var(--navy);font-size:14px}#pop h4 span{color:var(--orange);margin-right:6px}#pop .r{margin-top:4px}#pop .r b{display:block;font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted)}#pop .go{margin-top:8px;color:var(--muted);font-size:11px}
@media(max-width:820px){body{display:block}#side{position:static;height:auto;width:auto}main{padding:0 16px 60px}dl>div{grid-template-columns:1fr;gap:0}}
@media print{#side,.zoom,#pop{display:none}body{display:block}.chapter{break-before:page}}
`

const JS = `
(()=>{
const D=JSON.parse(document.getElementById('data').textContent),$=(s,r=document)=>[...r.querySelectorAll(s)];
const q=document.getElementById('q'),on=new Set(['draft','review','approved']);
function apply(){const t=q.value.trim().toLowerCase();let any=false;
$('[data-q]').forEach(e=>{const st=e.dataset.status,ok=(!st||on.has(st))&&(!t||e.dataset.q.includes(t));e.hidden=!ok;if(ok)any=true});
$('.sub').forEach(s=>{const items=$('[data-q]',s);const h=s.querySelector('h2');if(h)h.hidden=items.length>0&&items.every(i=>i.hidden)});
document.getElementById('none').hidden=any}
q.addEventListener('input',apply);
$('#chips .chip').forEach(b=>b.addEventListener('click',()=>{const s=b.dataset.s;on.has(s)?on.delete(s):on.add(s);b.classList.toggle('on');apply()}));
addEventListener('keydown',e=>{if(e.key==='/'&&document.activeElement!==q){e.preventDefault();q.focus()}else if(e.key==='Escape'){q.value='';apply();hide()}});
// hover cards
const pop=document.getElementById('pop');let timer;
const E=s=>s.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
function show(a){const r=D[a.dataset.id];if(!r)return;
pop.innerHTML='<div class="k">'+E(r.k)+(r.s?' · '+r.s:'')+'</div><h4><span>'+E(a.dataset.id)+'</span>'+E(r.t)+'</h4>'+r.f.map(f=>'<div class="r"><b>'+E(f[0])+'</b>'+E(f[1]).replace(/\\n/g,'<br>')+'</div>').join('')+'<div class="go">Click to jump</div>';
pop.hidden=false;const b=a.getBoundingClientRect(),w=pop.offsetWidth,h=pop.offsetHeight;
let x=Math.min(Math.max(8,b.left),innerWidth-w-8),y=b.bottom+6;if(y+h>innerHeight&&b.top-h-6>0)y=b.top-h-6;
pop.style.left=x+scrollX+'px';pop.style.top=y+scrollY+'px'}
function hide(){clearTimeout(timer);pop.hidden=true}
document.addEventListener('mouseover',e=>{const a=e.target.closest&&e.target.closest('a.ref');if(!a)return;clearTimeout(timer);timer=setTimeout(()=>show(a),150)});
document.addEventListener('mouseout',e=>{if(e.target.closest&&e.target.closest('a.ref'))hide()});
document.addEventListener('focusin',e=>{const a=e.target.closest&&e.target.closest('a.ref');if(a)show(a)});document.addEventListener('focusout',hide);
document.addEventListener('click',e=>{const a=e.target.closest&&e.target.closest('a.ref');if(!a)return;hide();const t=document.getElementById(a.getAttribute('href').slice(1));if(t&&t.hidden){q.value='';on.add('draft');on.add('review');on.add('approved');$('#chips .chip').forEach(c=>c.classList.add('on'));apply()}});
// scroll spy
const links=$('nav a[data-spy]');const io=new IntersectionObserver(es=>es.forEach(en=>{if(en.isIntersecting)links.forEach(l=>l.classList.toggle('on',l.dataset.spy===en.target.id))}),{rootMargin:'-10% 0px -80% 0px'});
$('.chapter').forEach(c=>io.observe(c));
// diagram zoom
$('.diagram').forEach(f=>{const s=f.querySelector('svg'),w=+f.dataset.w,h=+f.dataset.h;let z=Math.min(1,(f.clientWidth-20)/w);
const set=()=>{s.setAttribute('width',w*z);s.setAttribute('height',h*z)};set();
f.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;const d=+b.dataset.z;z=d===0?Math.min(1,(f.clientWidth-20)/w):Math.min(4,Math.max(.2,z*(d>0?1.25:.8)));set()})});
})();
`
