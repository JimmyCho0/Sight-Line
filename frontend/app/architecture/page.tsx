'use client';
import Link from 'next/link';
import React from 'react';

/* ── Design tokens ── */
const BG       = '#0a0a0f';
const SURFACE  = '#111118';
const SURFACE2 = '#18181f';
const BORDER   = 'rgba(255,255,255,0.08)';
const ACCENT   = '#00f5d4';
const TEXT     = '#f0f0f5';
const MUTED    = '#7a7a90';

/* ── Data ── */
const STEPS = [
  { num:'01', icon:'📷', title:'SEE',    color:ACCENT,    desc:'Camera captures a live frame. Ask in plain language — no menus, no extra taps.' },
  { num:'02', icon:'👁️', title:'GUIDE',  color:'#4285f4', desc:'Gemini identifies the exact object part and speaks the shortest possible next action.',           tag:'Gemini (scan)' },
  { num:'03', icon:'✅', title:'FINISH', color:'#7ae582', desc:'Completion checker fires automatically when the task looks done from a live snapshot.',             tag:'Gemini (completion)' },
  { num:'04', icon:'🧐', title:'CURATE', color:'#a78bfa', desc:'Memory Curator gates quality — low-value sessions are discarded before polluting memory.',         tag:'DigitalOcean Agent' },
  { num:'05', icon:'🧠', title:'BETTER', color:'#0080ff', desc:'Correction Digest compresses user-captioned photos into text so next scan carries clean context.', tag:'DigitalOcean Agent' },
];

/* Only sponsors that have actual runtime code in this repo */
const ACTIVE_SPONSORS = [
  { emoji:'🔬', name:'Google Gemini',  color:'#4285f4', role:'Powers the scan (object detection + bounding-box JSON) and completion (did the task finish?) stages via the Gemini multimodal API.' },
  { emoji:'☁️', name:'DigitalOcean',  color:'#0080ff', role:'Gradient Agent API is the default backend for the memory_curator and correction_digest pipeline stages — fully implemented HTTP client in llm_client.py.' },
  { emoji:'🔑', name:'Unkey',          color:'#ff6b35', role:'Every API call passes through verifyKey middleware — enforces rate limits, returns Retry-After headers, supports key revocation.' },
  { emoji:'💬', name:'Assistant UI',  color:'#8b5cf6', role:'@assistant-ui/react drives the chat UX in the Next.js frontend — message threads, streaming, and the correction-photo upload flow.' },
];

/* ════════════ Sub-components ════════════ */

function Divider({ label }: { label: string }) {
  return (
    <div style={{ display:'flex', alignItems:'center', gap:16, marginBottom:36 }}>
      <div style={{ flex:1, height:1, background:BORDER }} />
      <span style={{ fontSize:11, fontWeight:700, letterSpacing:'0.15em', textTransform:'uppercase', color:MUTED, whiteSpace:'nowrap' }}>{label}</span>
      <div style={{ flex:1, height:1, background:BORDER }} />
    </div>
  );
}

function StepCard({ step }: { step: typeof STEPS[number] }) {
  return (
    <div style={{ background:SURFACE, border:`1px solid ${BORDER}`, borderRadius:16, padding:'28px 22px', position:'relative', overflow:'hidden', display:'flex', flexDirection:'column', minHeight:220 }}>
      <div style={{ position:'absolute', top:0, left:0, right:0, height:2, background:`linear-gradient(90deg,transparent,${step.color},transparent)` }} />
      <div style={{ fontSize:11, fontWeight:700, color:step.color, letterSpacing:'0.1em', marginBottom:14 }}>{step.num}</div>
      <div style={{ fontSize:30, marginBottom:12 }}>{step.icon}</div>
      <div style={{ fontSize:15, fontWeight:800, letterSpacing:'-0.01em', marginBottom:10 }}>{step.title}</div>
      <div style={{ fontSize:13, color:MUTED, lineHeight:1.65, flex:1 }}>{step.desc}</div>
      {step.tag && (
        <div style={{ marginTop:16, alignSelf:'flex-start', fontSize:10, fontWeight:700, padding:'3px 10px', borderRadius:999, border:`1px solid ${step.color}50`, color:step.color, letterSpacing:'0.06em' }}>
          {step.tag}
        </div>
      )}
    </div>
  );
}

function ArchBox({ icon, title, badge, bc }: { icon:string; title:string; badge?:string; bc?:string }) {
  const badgeColor = bc ?? ACCENT;
  return (
    <div style={{ background:SURFACE2, border:`1px solid ${BORDER}`, borderRadius:12, padding:'16px 18px', flex:1, minWidth:150 }}>
      <div style={{ fontSize:20, marginBottom:8 }}>{icon}</div>
      <div style={{ fontSize:13, fontWeight:600, color:TEXT, lineHeight:1.45 }}>{title}</div>
      {badge && (
        <div style={{ marginTop:10, display:'inline-block', fontSize:10, fontWeight:700, padding:'2px 9px', borderRadius:999, background:`${badgeColor}18`, border:`1px solid ${badgeColor}40`, color:badgeColor, letterSpacing:'0.06em' }}>
          {badge}
        </div>
      )}
    </div>
  );
}

function ArchRow({ label, lc, children }: { label:string; lc?:string; children:React.ReactNode }) {
  const col = lc ?? MUTED;
  return (
    <div style={{ background:SURFACE, border:`1px solid ${lc ? `${lc}28` : BORDER}`, borderRadius:16, padding:'18px 22px', position:'relative' }}>
      {lc && <div style={{ position:'absolute', top:0, left:32, right:32, height:1, background:`linear-gradient(90deg,transparent,${lc}55,transparent)` }} />}
      <div style={{ fontSize:10, fontWeight:700, letterSpacing:'0.14em', textTransform:'uppercase', color:col, marginBottom:14 }}>{label}</div>
      <div style={{ display:'flex', gap:12, flexWrap:'wrap' }}>{children}</div>
    </div>
  );
}

function Arrow({ label }: { label?:string }) {
  return (
    <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:2, padding:'2px 0' }}>
      {label && <div style={{ fontSize:11, color:MUTED, letterSpacing:'0.03em' }}>{label}</div>}
      <div style={{ fontSize:20, color:`${ACCENT}80` }}>↓</div>
    </div>
  );
}

function SponsorCard({ s }: { s: typeof ACTIVE_SPONSORS[number] }) {
  return (
    <div style={{ background:SURFACE, border:`1px solid ${s.color}35`, borderRadius:16, padding:'22px 24px', position:'relative', overflow:'hidden', display:'flex', flexDirection:'column' }}>
      <div style={{ position:'absolute', top:0, left:0, right:0, height:2, background:`linear-gradient(90deg,transparent,${s.color},transparent)` }} />
      <div style={{ display:'flex', alignItems:'center', gap:12, marginBottom:12 }}>
        <span style={{ fontSize:26 }}>{s.emoji}</span>
        <div style={{ fontWeight:700, fontSize:15, color:TEXT }}>{s.name}</div>
      </div>
      <div style={{ fontSize:13, color:MUTED, lineHeight:1.65, flex:1 }}>{s.role}</div>
      <div style={{ marginTop:14, display:'inline-flex', alignItems:'center', gap:6, fontSize:10, fontWeight:700, color:s.color, letterSpacing:'0.07em' }}>
        <span style={{ width:6, height:6, borderRadius:'50%', background:s.color, display:'inline-block' }} />
        ACTIVE IN CODEBASE
      </div>
    </div>
  );
}

/* ════════════ Architecture Diagram ════════════ */

function ArchDiagram() {
  return (
    <div style={{ display:'flex', flexDirection:'column', gap:6 }}>
      <ArchRow label="User" lc="#888888">
        <ArchBox icon="📱" title="Camera · Plain Language Question" />
      </ArchRow>
      <Arrow label="live frame + question" />

      <ArchRow label="Frontend" lc={ACCENT}>
        <ArchBox icon="🖥️" title="Next.js 16 · Live Camera · Bounding Box Overlay" />
        <ArchBox icon="💬" title="Chat UI" badge="@assistant-ui/react" bc="#8b5cf6" />
        <ArchBox icon="🧠" title="/memory · Table · Graph · Corrections" />
      </ArchRow>
      <Arrow label="POST /api/scan  ·  base64 frame + question" />

      <ArchRow label="Auth Gate" lc="#ff6b35">
        <ArchBox icon="🔑" title="verifyKey · Rate Limits · Retry-After headers · Revocation" badge="Unkey" bc="#ff6b35" />
      </ArchRow>
      <Arrow label="Bearer verified ✓" />

      <ArchRow label="Backend · FastAPI" lc={ACCENT}>
        <ArchBox icon="⚙️" title="Orchestrator · coordinates all pipeline stages end-to-end" />
      </ArchRow>
      <Arrow />

      <div style={{ display:'grid', gridTemplateColumns:'repeat(4,1fr)', gap:10 }}>
        <div style={{ background:SURFACE, border:`1px solid #4285f428`, borderRadius:14, padding:'16px 18px' }}>
          <div style={{ fontSize:10, fontWeight:700, letterSpacing:'0.12em', textTransform:'uppercase', color:'#4285f4', marginBottom:12 }}>① Scan</div>
          <ArchBox icon="👁️" title="Vision · object + part detection · bounding box JSON" badge="Gemini" bc="#4285f4" />
        </div>
        <div style={{ background:SURFACE, border:`1px solid #4285f428`, borderRadius:14, padding:'16px 18px' }}>
          <div style={{ fontSize:10, fontWeight:700, letterSpacing:'0.12em', textTransform:'uppercase', color:'#4285f4', marginBottom:12 }}>② Completion</div>
          <ArchBox icon="✅" title="Completion check · did the task finish?" badge="Gemini" bc="#4285f4" />
        </div>
        <div style={{ background:SURFACE, border:`1px solid #0080ff28`, borderRadius:14, padding:'16px 18px' }}>
          <div style={{ fontSize:10, fontWeight:700, letterSpacing:'0.12em', textTransform:'uppercase', color:'#0080ff', marginBottom:12 }}>③ Curate</div>
          <ArchBox icon="🧐" title="Memory Curator · quality gate before SQLite write" badge="DO Agent" bc="#0080ff" />
        </div>
        <div style={{ background:SURFACE, border:`1px solid #0080ff28`, borderRadius:14, padding:'16px 18px' }}>
          <div style={{ fontSize:10, fontWeight:700, letterSpacing:'0.12em', textTransform:'uppercase', color:'#0080ff', marginBottom:12 }}>④ Digest</div>
          <ArchBox icon="📝" title="Correction Digest · compress photos → text summary" badge="DO Agent" bc="#0080ff" />
        </div>
      </div>
      <Arrow />

      <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:10 }}>
        <ArchRow label="LLM · Scan + Completion" lc="#4285f4">
          <ArchBox icon="🔬" title="Gemini API (gemini-flash) · multimodal · JSON response" badge="Google Gemini" bc="#4285f4" />
        </ArchRow>
        <ArchRow label="LLM · Curator + Digest" lc="#0080ff">
          <ArchBox icon="☁️" title="DigitalOcean Gradient Agent · OpenAI-compatible endpoint" badge="DigitalOcean" bc="#0080ff" />
        </ArchRow>
      </div>
      <Arrow label="persist memory" />

      <ArchRow label="Storage" lc="#d4a017">
        <ArchBox icon="🗄️" title="SQLite · learning store · reference JPEG images on disk" />
      </ArchRow>
    </div>
  );
}

/* ════════════ Page ════════════ */

export default function ArchitecturePage() {
  return (
    <main style={{ background:BG, minHeight:'100vh', color:TEXT, fontFamily:'var(--font-inter,sans-serif)' }}>
      <style>{`
        @keyframes sl-glow { 0%,100%{text-shadow:0 0 24px #00f5d480} 50%{text-shadow:0 0 56px #00f5d4cc,0 0 90px #00f5d440} }
        .sl-hero-word { animation: sl-glow 3s ease-in-out infinite; }
      `}</style>

      {/* Nav */}
      <nav style={{ padding:'16px 40px', borderBottom:`1px solid ${BORDER}`, display:'flex', alignItems:'center', justifyContent:'space-between', position:'sticky', top:0, background:`${BG}e8`, backdropFilter:'blur(14px)', zIndex:100 }}>
        <Link href="/" style={{ color:ACCENT, textDecoration:'none', fontWeight:800, fontSize:17, display:'flex', alignItems:'center', gap:10, letterSpacing:'-0.02em' }}>
          <span style={{ filter:`drop-shadow(0 0 8px ${ACCENT})` }}>◎</span> Sight-Line
        </Link>
        <span style={{ fontSize:12, color:MUTED, fontWeight:600, letterSpacing:'0.08em', textTransform:'uppercase' }}>Architecture &amp; Sponsors</span>
        <Link href="/" style={{ fontSize:12, color:ACCENT, textDecoration:'none', fontWeight:600, padding:'7px 16px', borderRadius:999, border:`1px solid ${ACCENT}40`, background:`${ACCENT}10` }}>
          ← App
        </Link>
      </nav>

      {/* Hero */}
      <section style={{ padding:'90px 40px 70px', textAlign:'center', maxWidth:860, margin:'0 auto' }}>
        <div style={{ fontSize:11, fontWeight:700, letterSpacing:'0.18em', textTransform:'uppercase', color:ACCENT, marginBottom:22 }}>How It Works</div>
        <h1 style={{ fontSize:'clamp(36px,6vw,70px)', fontWeight:900, letterSpacing:'-0.04em', lineHeight:1.05, marginBottom:28 }}>
          See → Guide → Finish →{' '}
          <span className="sl-hero-word" style={{ color:ACCENT }}>Learn → Better</span>
        </h1>
        <p style={{ fontSize:17, color:MUTED, maxWidth:620, margin:'0 auto', lineHeight:1.75 }}>
          Sight-Line turns your phone&apos;s camera into a real-time coach for physical objects.
          Ask in plain language, it locks onto the part that matters, guides you step by step,
          and remembers what worked next time.
        </p>
      </section>

      {/* Step Loop */}
      <section style={{ padding:'0 40px 90px', maxWidth:1140, margin:'0 auto' }}>
        <Divider label="The Loop" />
        <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))', gap:16 }}>
          {STEPS.map((step, i) => <StepCard key={i} step={step} />)}
        </div>
      </section>

      {/* Architecture */}
      <section style={{ padding:'0 40px 90px', maxWidth:960, margin:'0 auto' }}>
        <Divider label="Architecture" />
        <ArchDiagram />
      </section>

      {/* Active Sponsors */}
      <section style={{ padding:'0 40px 90px', maxWidth:1140, margin:'0 auto' }}>
        <Divider label="Tech Stack" />
        <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(300px,1fr))', gap:18 }}>
          {ACTIVE_SPONSORS.map((s, i) => <SponsorCard key={i} s={s} />)}
        </div>
      </section>

      {/* Footer */}
      <footer style={{ borderTop:`1px solid ${BORDER}`, padding:'32px 40px', textAlign:'center', color:MUTED, fontSize:13 }}>
        <span style={{ color:ACCENT, fontWeight:700 }}>◎ Sight-Line</span>
        {' '}— See · Guide · Finish · Learn · Better
      </footer>
    </main>
  );
}
