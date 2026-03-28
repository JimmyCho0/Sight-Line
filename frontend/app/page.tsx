'use client';
import Link from 'next/link';
import '@/app/globals.css';

const ACCENT = '#00f5d4';
const BG = '#0a0a0f';
const SURFACE = '#111118';
const BORDER = 'rgba(255,255,255,0.08)';
const TEXT = '#f0f0f5';
const MUTED = '#7a7a90';

const STEPS = [
  { num: '01', icon: '📷', title: 'ASK', color: ACCENT, desc: 'Point your camera and ask a question in plain language — no menus, no taps.' },
  { num: '02', icon: '👁️', title: 'GUIDE', color: '#4285f4', desc: 'AI identifies the exact part and speaks the shortest possible next action.' },
  { num: '03', icon: '✅', title: 'FINISH', color: '#7ae582', desc: 'Completion checker fires when the task looks done — no manual confirmation.' },
  { num: '04', icon: '🧠', title: 'LEARN', color: '#a78bfa', desc: 'Quality sessions are saved to memory — next time starts smarter.' },
];

function StepCard({ step }: { step: typeof STEPS[0] }) {
  return (
    <div className="step-card" style={{ background: SURFACE, border: `1px solid ${step.color}20`, borderRadius: 16, padding: '28px 24px', position: 'relative', overflow: 'hidden' }}>
      <div style={{ position: 'absolute', top: 16, right: 18, fontSize: 11, fontWeight: 700, color: step.color, opacity: 0.6 }}>{step.num}</div>
      <div style={{ fontSize: 32, marginBottom: 14 }}>{step.icon}</div>
      <div style={{ fontSize: 14, fontWeight: 800, letterSpacing: '0.1em', color: step.color, marginBottom: 10 }}>{step.title}</div>
      <p style={{ fontSize: 13, color: MUTED, lineHeight: 1.65, margin: 0 }}>{step.desc}</p>
    </div>
  );
}

export default function Home() {
  return (
    <main style={{ background: BG, minHeight: '100vh', color: TEXT, fontFamily: 'var(--font-inter, sans-serif)' }}>
      <style>{`
        @keyframes sl-glow { 0%,100%{text-shadow:0 0 24px #00f5d480} 50%{text-shadow:0 0 56px #00f5d4cc,0 0 90px #00f5d440} }
        @keyframes float { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-8px)} }
        .sl-hero-word { animation: sl-glow 3s ease-in-out infinite; }
        .step-card { transition: transform 0.2s ease, box-shadow 0.2s ease; }
        .step-card:hover { transform: translateY(-4px); box-shadow: 0 12px 40px rgba(0,0,0,0.4); }
        .cta-btn { transition: transform 0.2s ease, box-shadow 0.2s ease; }
        .cta-btn:hover { transform: scale(1.04); box-shadow: 0 0 48px #00f5d480, 0 4px 20px rgba(0,0,0,0.4); }
        .float-icon { animation: float 3s ease-in-out infinite; }
        .nav-link { transition: color 0.15s ease; }
        .nav-link:hover { color: #00f5d4; }
      `}</style>

      {/* Nav */}
      <nav style={{ padding: '16px 40px', borderBottom: `1px solid ${BORDER}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', position: 'sticky', top: 0, background: `${BG}e8`, backdropFilter: 'blur(14px)', zIndex: 100 }}>
        <div style={{ color: ACCENT, fontWeight: 800, fontSize: 17, display: 'flex', alignItems: 'center', gap: 10, letterSpacing: '-0.02em' }}>
          <span style={{ filter: `drop-shadow(0 0 8px ${ACCENT})` }}>◎</span> Sight-Line
        </div>
        <div style={{ display: 'flex', gap: 20, alignItems: 'center' }}>
          <Link href="/memory" className="nav-link" style={{ fontSize: 13, color: MUTED, textDecoration: 'none', fontWeight: 600 }}>Memory</Link>
          <Link href="/architecture" className="nav-link" style={{ fontSize: 13, color: MUTED, textDecoration: 'none', fontWeight: 600 }}>Architecture</Link>
          <Link href="/scan" style={{ fontSize: 13, color: ACCENT, textDecoration: 'none', fontWeight: 600, padding: '8px 18px', borderRadius: 999, border: `1px solid ${ACCENT}40`, background: `${ACCENT}10` }}>
            Open App →
          </Link>
        </div>
      </nav>

      {/* Hero */}
      <section style={{ padding: '100px 40px 80px', textAlign: 'center', maxWidth: 900, margin: '0 auto' }}>
        <div className="float-icon" style={{ fontSize: 56, marginBottom: 24, filter: `drop-shadow(0 0 20px ${ACCENT}60)` }}>◎</div>
        <h1 style={{ fontSize: 'clamp(40px, 7vw, 72px)', fontWeight: 900, letterSpacing: '-0.04em', lineHeight: 1.05, marginBottom: 28 }}>
          Your camera becomes a{' '}
          <span className="sl-hero-word" style={{ color: ACCENT }}>real-time coach</span>
        </h1>
        <p style={{ fontSize: 18, color: MUTED, maxWidth: 640, margin: '0 auto 40px', lineHeight: 1.75 }}>
          Point at any object, ask in plain language. Sight-Line locks onto the part that matters, guides you step by step, and <strong style={{ color: TEXT }}>remembers what worked</strong> next time.
        </p>
        <Link
          href="/scan"
          className="cta-btn"
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 12,
            padding: '18px 42px', borderRadius: 999, background: ACCENT, color: BG,
            fontSize: 16, fontWeight: 700, letterSpacing: '0.02em', textDecoration: 'none',
            boxShadow: `0 0 32px ${ACCENT}60, 0 2px 12px rgba(0,0,0,0.3)`,
          }}
        >
          <span style={{ fontSize: 20 }}>◎</span> Start Scanning
        </Link>
      </section>

      {/* Steps */}
      <section style={{ padding: '40px 40px 100px', maxWidth: 1100, margin: '0 auto' }}>
        <div style={{ textAlign: 'center', marginBottom: 48 }}>
          <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.18em', textTransform: 'uppercase', color: ACCENT, marginBottom: 14 }}>How It Works</div>
          <h2 style={{ fontSize: 'clamp(28px, 4vw, 40px)', fontWeight: 800, letterSpacing: '-0.03em' }}>See → Guide → Finish → Learn</h2>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 20 }}>
          {STEPS.map((step, i) => <StepCard key={i} step={step} />)}
        </div>
      </section>

      {/* Features */}
      <section style={{ padding: '60px 40px 100px', background: SURFACE, borderTop: `1px solid ${BORDER}`, borderBottom: `1px solid ${BORDER}` }}>
        <div style={{ maxWidth: 900, margin: '0 auto', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 40 }}>
          <div>
            <div style={{ fontSize: 28, marginBottom: 12 }}>🎯</div>
            <h3 style={{ fontSize: 16, fontWeight: 700, marginBottom: 8, letterSpacing: '-0.01em' }}>Precision Targeting</h3>
            <p style={{ fontSize: 13, color: MUTED, lineHeight: 1.7, margin: 0 }}>
              Bounding boxes track the exact part you care about — even as you move. No guessing which button or clip the manual means.
            </p>
          </div>
          <div>
            <div style={{ fontSize: 28, marginBottom: 12 }}>🗣️</div>
            <h3 style={{ fontSize: 16, fontWeight: 700, marginBottom: 8, letterSpacing: '-0.01em' }}>Voice In, Voice Out</h3>
            <p style={{ fontSize: 13, color: MUTED, lineHeight: 1.7, margin: 0 }}>
              Ask with your voice, get spoken guidance. Your hands stay free for the task. Natural, conversational, zero friction.
            </p>
          </div>
          <div>
            <div style={{ fontSize: 28, marginBottom: 12 }}>💾</div>
            <h3 style={{ fontSize: 16, fontWeight: 700, marginBottom: 8, letterSpacing: '-0.01em' }}>Smart Memory</h3>
            <p style={{ fontSize: 13, color: MUTED, lineHeight: 1.7, margin: 0 }}>
              Quality sessions become learnings. Next time you ask about a similar object, the system starts smarter — not from scratch.
            </p>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer style={{ padding: '40px', textAlign: 'center', color: MUTED, fontSize: 13 }}>
        <span style={{ color: ACCENT, fontWeight: 700 }}>◎ Sight-Line</span>
        {' '}— See · Guide · Finish · Learn · Better
      </footer>
    </main>
  );
}
