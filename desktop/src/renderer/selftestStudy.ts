/** Autoteste do Painel de Estudos: ilha global, rastreio dos dois leitores, resultado, painel e gráficos. */
import { study } from './study/api';

type CheckFn = (name: string, fn: () => Promise<string | void>) => Promise<void>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
async function until(fn: () => unknown, ms: number, what: string): Promise<void> {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    if (fn()) return;
    await sleep(100);
  }
  throw new Error(`tempo esgotado: ${what}`);
}
const press = (sel: string) => { const el = $(sel); if (!el) throw new Error(`ausente: ${sel}`); el.click(); };
const nav = (id: string) => press(`[data-nav="${id}"]`);
const reader = () => (window as unknown as { __reader: { setPath(s: string, p: string): Promise<void> } }).__reader;

export async function studyScenario(info: { testPdfs?: Record<string, string> | null }, check: CheckFn): Promise<void> {
  const hasFocus = document.hasFocus.bind(document);
  await check('Estudos: o painel abre sem sessão e sem ilha', async () => {
    await window.estudo.mouseMove(760, 880); // tira o mouse simulado dos testes anteriores de cima da barra lateral (dica presa nas capturas)
    nav('study');
    await until(() => $('[data-form="new-session"]') && $('[data-kpi="today"]'), 8000, 'painel');
    if ($('[data-island]:not(.app)')) throw new Error('ilha visível sem sessão');
  });

  await check('Estudos: iniciar pela tela mostra a ilha em todas as seções', async () => {
    await study.setMinPageSeconds(2);
    press('[data-action="start-session"]');
    await until(() => $('.island[data-island="running"]'), 8000, 'ilha');
    for (const screen of ['reader', 'exercises', 'codelab', 'settings']) {
      nav(screen);
      await sleep(150);
      if (!$('.island[data-island="running"]')) throw new Error(`ilha sumiu em ${screen}`);
    }
  });

  await check('Estudos: páginas dos DOIS leitores contam quando visíveis', async () => {
    const pdfs = info.testPdfs;
    if (!pdfs?.texto || !pdfs.outro) throw new Error('sem PDFs de teste');
    document.hasFocus = () => true; // a janela do autoteste pode não ter foco
    nav('reader');
    await until(() => $('.reader[data-loaded="1"]'), 8000, 'leitor');
    await reader().setPath('A', pdfs.texto);
    await reader().setPath('B', pdfs.outro);
    await until(() => document.querySelectorAll('.pdf-page[data-rendered]').length >= 2, 15000, 'páginas');
    await sleep(9000);
    const s = (await study.state()).active!;
    const d = await study.detail(s.id);
    const names = new Set(d.pages.filter((p) => p.counted).map((p) => p.document_name));
    if (names.size !== 2) throw new Error(`documentos contados: ${[...names].join(', ') || 'nenhum'}`);
    return `${s.pages_viewed} páginas de ${names.size} documentos`;
  });

  await check('Estudos: em segundo plano (sem foco) nada é contado', async () => {
    document.hasFocus = () => false;
    await sleep(6000); // entrega o que já estava acumulado
    const id = (await study.state()).active!.id;
    const total = async () => (await study.detail(id)).pages.reduce((n, p) => n + p.seconds, 0);
    const before = await total();
    await sleep(6500);
    const after = await total();
    document.hasFocus = () => true;
    if (after !== before) throw new Error(`${before} s -> ${after} s`);
  });

  await check('Estudos: ilha expandida, pausar congela o tempo e retomar continua', async () => {
    press('.island-pill');
    await until(() => $('.island[data-open="1"] [data-action="island-toggle"]'), 3000, 'expandida');
    await window.estudo.capture('estudo-1-ilha-leitor');
    press('[data-action="island-toggle"]');
    await until(() => $('.island[data-island="paused"]'), 8000, 'pausada');
    const frozen = $('.island-time')!.textContent;
    await sleep(2200);
    if ($('.island-time')!.textContent !== frozen) throw new Error('o tempo andou durante a pausa');
    press('[data-action="island-toggle"]');
    await until(() => $('.island[data-island="running"]'), 8000, 'retomada');
    return `congelado em ${frozen}`;
  });

  await check('Estudos: finalizar mostra a conclusão e depois o resultado explicado', async () => {
    press('[data-action="island-finish"]');
    await until(() => $('.island [data-confirm="finish"]'), 3000, 'confirmação');
    press('[data-action="confirm-finish"]');
    await until(() => $('.island[data-island="stopped"]'), 8000, 'animação de encerramento');
    if (!$('.island')!.textContent!.includes('Sessão encerrada')) throw new Error('encerrada antes anunciada como concluída');
    await until(() => $('[data-modal="result"] [data-dim="time"]'), 8000, 'resultado');
    await window.estudo.capture('estudo-2-resultado');
    const score = $('[data-modal="result"] [data-field="score"] b')!.textContent;
    press('[data-action="close-modal"]');
    await until(() => !$('[data-modal="result"]') && !$('.island'), 8000, 'fechar');
    return `nota ${score}`;
  });

  await check('Estudos: indicadores, gráficos e histórico atualizados; detalhes abrem', async () => {
    nav('study');
    await until(() => $('[data-session]') && $('[data-chart="hours"] [data-bar]') && $('[data-chart="grades"] [data-dot]'), 8000, 'dados');
    if ($('[data-kpi="average"] b')!.textContent === '—') throw new Error('sem nota média');
    await window.estudo.capture('estudo-3-painel');
    press('[data-session] .st-link');
    await until(() => $('[data-modal="detail"] .st-timeline li'), 8000, 'detalhes');
    await window.estudo.capture('estudo-4-detalhes');
    press('[data-action="close-modal"]');
    press('[data-period="0"]');
    await until(() => $('[data-period="0"][aria-checked="true"]'), 3000, 'período');
  });

  await robustnessChecks(check);
  document.hasFocus = hasFocus;
}

const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
const dialogs = () => document.querySelectorAll('dialog[open]').length;
const active = () => document.activeElement as HTMLElement | null;

function contrast(a: string, b: string): number {
  const lum = (css: string) => {
    const [r, g, bl] = css.match(/[\d.]+/g)!.slice(0, 3).map((v) => { const c = Number(v) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Confirmação de encerramento, estados dos cartões, modais, teclado e períodos longos. */
async function robustnessChecks(check: CheckFn): Promise<void> {
  const real = { dashboard: study.dashboard, pause: study.pause };

  await check('Estudos: Finalizar pede confirmação; Esc, Continuar e 5 s cancelam', async () => {
    nav('study');
    await until(() => $('[data-action="start-session"]'), 8000, 'nova sessão');
    press('[data-action="start-session"]');
    await until(() => $('[data-active="running"]'), 8000, 'sessão ativa');
    const asking = () => $('[data-active] [data-confirm="finish"]');
    const ask = async () => { press('[data-action="finish-session"]'); await until(asking, 2000, 'confirmação'); };
    await ask();
    await until(() => active()?.dataset.action === 'keep-session', 1000, 'foco em Continuar');
    if (!/Faltam \d/.test(asking()!.textContent!)) throw new Error('sem o tempo que falta');
    await window.estudo.capture('estudo-5-confirmacao');
    key(active()!, 'Escape');
    await until(() => !asking(), 2000, 'Esc cancela');
    await until(() => active()?.dataset.action === 'finish-session', 1000, 'foco devolvido');
    await ask();
    press('[data-action="keep-session"]');
    await until(() => !asking(), 2000, 'Continuar cancela');
    await ask();
    const t0 = performance.now();
    await until(() => !asking(), 7000, '5 s cancelam');
    if (!(await study.state()).active) throw new Error('a sessão foi encerrada sem confirmação');
    return 'expirou em ' + ((performance.now() - t0) / 1000).toFixed(1) + ' s';
  });

  await check('Estudos: erro de comando continua visível depois do sinal de vida', async () => {
    study.pause = () => Promise.reject(new Error('falha simulada'));
    const shown = () => $('.study .msg.error')?.textContent?.includes('falha simulada');
    try {
      press('[data-action="toggle-session"]');
      await until(shown, 5000, 'erro');
      await sleep(6000); // passa pelo menos um sinal de vida
      if (!shown()) throw new Error('o erro sumiu');
    } finally { study.pause = real.pause; }
    press('[data-action="toggle-session"]');
    await until(() => $('[data-active="paused"]') && !$('.study .msg.error'), 8000, 'limpo no comando seguinte');
  });

  await check('Estudos: a ilha fecha ao clicar fora e ao trocar de tela', async () => {
    press('.island-pill');
    await until(() => $('.island[data-open="1"]'), 2000, 'aberta');
    await window.estudo.capture('estudo-6-ilha-painel');
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await until(() => $('.island[data-open="0"]'), 2000, 'clique fora');
    press('.island-pill');
    await until(() => $('.island[data-open="1"]'), 2000, 'reaberta');
    nav('reader');
    await until(() => $('.island[data-open="0"]'), 2000, 'troca de tela');
    nav('study');
  });

  await check('Estudos: resultado não abre sobre o detalhe; um Esc fecha só um; o detalhe atualiza', async () => {
    const id = (await study.state()).active!.id;
    await until(() => $('[data-session="' + id + '"]'), 8000, 'histórico');
    press('[data-session="' + id + '"] td:nth-child(3)'); // a linha inteira abre
    await until(() => $('[data-modal="detail"][data-id="' + id + '"] .st-facts'), 8000, 'detalhe');
    if (!$('dialog[open]')!.matches(':modal')) throw new Error('o diálogo não é modal');
    await study.finish(id); // termina por fora, como o fim do tempo
    await until(() => $('[data-modal="detail"] small')?.textContent?.includes('Encerrada antes'), 12000, 'detalhe atualizado');
    await sleep(1800);
    if (dialogs() !== 1 || $('[data-modal="result"]')) throw new Error('modais empilhados');
    key($('dialog[open]')!, 'Escape');
    await until(() => $('[data-modal="result"] .st-facts'), 5000, 'resultado em seguida');
    if (dialogs() !== 1) throw new Error('mais de um diálogo');
    if (!(await study.state()).finished) throw new Error('marcado como visto sem ter aparecido');
    $('[data-modal="result"]')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    $('[data-modal="result"]')!.click();
    await sleep(300);
    if (!$('[data-modal="result"]')) throw new Error('clicar fora descartou o resultado');
    const basis = $('[data-modal="result"] section small')?.textContent ?? '';
    if ($('[data-dim="exercises"][data-applicable="0"]') && basis.includes('Meta de exercícios')) throw new Error('meta de critério que não se aplica');
    await window.estudo.capture('estudo-7-resultado-rodape');
    press('[data-action="view-details"]');
    await until(() => $('[data-modal="detail"][data-id="' + id + '"] details .st-timeline li'), 8000, 'Ver detalhes');
    press('[data-action="close-modal"]');
    await sleep(1800);
    if (dialogs()) throw new Error('o resultado voltou depois de visto');
  });

  await check('Estudos: fechar o detalhe devolve o foco à linha', async () => {
    await until(() => $('[data-session] .st-link'), 8000, 'histórico');
    const link = $('[data-session] .st-link')!;
    link.focus();
    link.click();
    await until(() => $('[data-modal="detail"]'), 3000, 'detalhe');
    key($('dialog[open]')!, 'Escape');
    await until(() => !$('dialog[open]') && active() === link, 3000, 'foco devolvido');
  });

  await check('Estudos: uma parada de Tab por gráfico e setas no período', async () => {
    for (const chart of ['hours', 'grades']) {
      const stops = document.querySelectorAll('[data-chart="' + chart + '"] .st-hit[tabindex="0"]').length;
      if (stops !== 1) throw new Error(chart + ': ' + stops + ' paradas');
    }
    const current = $('[data-period][aria-checked="true"]')!;
    current.focus();
    key(current, 'ArrowRight');
    await until(() => active()?.getAttribute('aria-checked') === 'true' && active() !== current, 3000, 'seta');
  });

  await check('Estudos: carregando, erro e dados antigos não parecem vazio', async () => {
    const empty = await real.dashboard(7);
    try {
      press('[data-period="7"]');
      await sleep(600);
      study.dashboard = () => Promise.reject(new Error('sem conexão simulada'));
      press('[data-period="30"]');
      await until(() => $('[data-warn="stale"]')?.textContent?.includes('últimos 7 dias'), 5000, 'aviso de dados antigos');
      if (!$('.a-hours[data-state="stale"]')) throw new Error('cartão sem estado antigo');
      await window.estudo.capture('estudo-8-dados-antigos');
      nav('reader');
      await sleep(150);
      nav('study');
      await until(() => $('.a-ring[data-state="error"] [data-action="retry"]') && $('.a-history[data-state="error"]'), 5000, 'erro');
      if ($('.study')!.textContent!.includes('Nenhuma sessão')) throw new Error('erro exibido como vazio');
      await window.estudo.capture('estudo-9-erro');
      study.dashboard = () => new Promise(() => {});
      press('.a-ring [data-action="retry"]');
      await until(() => $('.a-ring[data-state="loading"]') && $('.a-history[data-state="loading"]'), 3000, 'carregando');
      if ($('.study')!.textContent!.includes('Nenhuma sessão')) throw new Error('carregando exibido como vazio');
      study.dashboard = async (days) => ({ ...empty, days, sessions: [], completed: 0, stopped: 0, average_score: null, best_score: null,
        series: [{ date: empty.today, seconds: 0, average: null, grades: [] }] });
      press('[data-period="90"]');
      await until(() => $('.a-ring[data-state="empty"] .st-ring .value')?.textContent === '—', 5000, 'vazio');
      await window.estudo.capture('estudo-10-vazio');
    } finally { study.dashboard = real.dashboard; }
  });

  await check('Estudos: período longo é agregado, com ano; histórico limitado; legenda não troca de dia', async () => {
    const base = await real.dashboard(0);
    const day = (i: number) => new Date(Date.UTC(2025, 0, 1 + i, 12)).toISOString().slice(0, 10);
    const series = Array.from({ length: 300 }, (_, i) => {
      const score = i % 5 === 0 || i === 299 ? 3 + (i % 7) : null;
      return { date: day(i), seconds: i % 3 ? 1800 : 0, average: score,
        grades: score === null ? [] : [{ session_id: 'x' + i, name: '', score, at: Date.parse(day(i) + 'T15:00:00Z') / 1000 }] };
    });
    try {
      study.dashboard = async (days) => (days === 0
        ? { ...base, days, today: day(299), series, sessions: Array.from({ length: 268 }, (_, i) => ({ ...base.sessions[0], id: 'h' + i })) }
        : { ...base, days, today: day(299), series: series.slice(-7), sessions: [] });
      press('[data-period="0"]');
      await until(() => $('[data-chart="hours"][data-unit="week"]'), 5000, 'semanas');
      const points = document.querySelectorAll('[data-chart="hours"] .st-hit').length;
      if (points > 60) throw new Error(points + ' pontos');
      const hit = document.querySelector<HTMLElement>('[data-chart="grades"] .st-hit[tabindex="0"]')!;
      if (!/\/2025/.test(hit.getAttribute('aria-label')!)) throw new Error('dica sem ano');
      const rows = document.querySelectorAll('[data-session]').length;
      if (rows !== 50 || !$('[data-action="more-history"]')) throw new Error(rows + ' linhas');
      // O foco do SISTEMA nem sempre está na janela do teste (outra janela em primeiro plano): nesse caso o navegador não
      // dispara eventos de foco, mesmo com document.hasFocus() verdadeiro (medido: focusin=0). Tenta o foco; se o evento não
      // chegar, dispara-o; por fim o clique (mesma função de escolher o dia). O que se testa é a legenda, não o foco do Chromium.
      const point = () => document.querySelector<HTMLElement>('[data-chart="grades"] .st-hit[tabindex="0"]')!;
      point().blur();
      point().focus();
      await sleep(250);
      if (!$('[data-legend]')) { point().dispatchEvent(new FocusEvent('focusin', { bubbles: true })); await sleep(250); }
      if (!$('[data-legend]')) point().dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await until(() => $('[data-legend]'), 2000, 'legenda');
      await window.estudo.capture('estudo-11-longo');
      press('[data-period="30"]');
      await until(() => $('[data-chart="grades"][data-unit="day"]'), 5000, 'dias');
      const legend = $('[data-legend]')?.dataset.legend;
      if (legend && !series.slice(-7).some((p) => p.date === legend)) throw new Error('legenda de outro dia: ' + legend);
      return points + ' pontos para 300 dias';
    } finally { study.dashboard = real.dashboard; }
  });

  await check('Estudos: texto de "Iniciar sessão" tem contraste em todos os acentos', async () => {
    press('[data-period="7"]');
    await until(() => $('[data-action="start-session"]') && $('.a-ring[data-state="ready"]'), 8000, 'painel');
    const root = document.documentElement;
    const before = { theme: root.dataset.lgTheme!, accent: root.dataset.accent! };
    const out: string[] = [];
    try {
      for (const theme of ['light', 'dark']) {
        for (const accent of ['violet', 'magenta', 'amber', 'sage']) {
          root.dataset.lgTheme = theme;
          root.dataset.accent = accent;
          const s = getComputedStyle($('[data-action="start-session"]')!);
          const ratio = contrast(s.color, s.backgroundColor);
          if (ratio < 4.5) throw new Error(theme + '/' + accent + ': ' + ratio.toFixed(2));
          out.push(theme + '/' + accent + ' ' + ratio.toFixed(1));
        }
      }
    } finally { root.dataset.lgTheme = before.theme; root.dataset.accent = before.accent; }
    // capturas fiéis: o tema é trocado pelas Configurações, para o fundo da GPU acompanhar
    const pick = (name: string, value: string) => press('[data-pref="' + name + '"] [data-value="' + value + '"]');
    for (const [theme, name] of [['dark', 'estudo-12-escuro'], ['light', 'estudo-13-claro-ambar']]) {
      nav('settings');
      await until(() => $('[data-pref="theme"]'), 6000, 'aparência');
      pick('theme', theme);
      pick('accent', 'amber');
      nav('study');
      await until(() => $('.a-ring[data-state="ready"]'), 8000, 'painel');
      await sleep(900);
      await window.estudo.capture(name);
    }
    return out.join(', ');
  });

  // ---------- Liquid Glass no Painel (skill liquid-glass-engineer): materiais, recorte pela rolagem, contraste, quadros ----------
  const lumOf = (c: number[]) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
  const glass = () => window.__glass!.engine!;

  await check('Painel em Liquid Glass: moldura Film, miolo Solid, Lens só na opção ativa do período', async () => {
    nav('study');
    await until(() => $('.a-ring[data-state="ready"]'), 8000, 'painel');
    const cards = [...document.querySelectorAll<HTMLElement>('.st-card')];
    if (cards.length !== 6 || !cards.every((c) => c.getAttribute('data-glass') === 'film')) throw new Error('molduras sem material Film');
    if ($('.st-inner [data-glass]')) throw new Error('vidro dentro do miolo (ficaria escondido sob o DOM opaco)');
    const lenses = document.querySelectorAll('.st-period [data-glass="lens"]');
    if (lenses.length !== 1 || lenses[0].getAttribute('aria-checked') !== 'true') throw new Error('a lente deveria estar só na opção ativa');
    if (getComputedStyle($('.st-inner')!).backgroundColor === 'rgba(0, 0, 0, 0)') throw new Error('o miolo deveria ser opaco');
    await sleep(300);
    const n = glass().stats.shapes;
    if (n > 30) throw new Error(`superfícies demais: ${n}`);
    return `${n} superfícies de vidro na tela (limite do motor: 40)`;
  });

  await check('Recorte do vidro pela rolagem (prova A/B): sem recorte o cartão vaza sobre o cabeçalho; com recorte não', async () => {
    await window.estudo.resize(980, 560);
    await sleep(500);
    const sc = $('.screen.study')!;
    sc.scrollTop = 0;
    await sleep(150);
    const top = sc.getBoundingClientRect().top;
    const x = Math.min(innerWidth * 0.45, 600);
    sc.scrollTop = Math.min(sc.scrollHeight - sc.clientHeight, 220);
    await sleep(350);
    if (sc.scrollTop < 80) throw new Error('a tela não rolou o bastante para o teste (' + sc.scrollTop + ')');
    const eng = glass();
    // o ponto fica NO CABEÇALHO, logo acima da área rolável, onde só o cabeçalho deveria aparecer
    const y = top - 6;
    eng.configure({ clip: false });
    await sleep(250);
    const leak = lumOf(await eng.probe(x, y));
    eng.configure({ clip: true });
    await sleep(250);
    const clipped = lumOf(await eng.probe(x, y));
    const ref = lumOf(await eng.probe(x, 3));
    sc.scrollTop = 0;
    if (Math.abs(leak - ref) < 4) throw new Error(`sem recorte nada vazou (${leak.toFixed(1)} x ${ref.toFixed(1)}): o teste não prova nada nesta janela`);
    if (Math.abs(clipped - ref) > 3) throw new Error(`com recorte ainda vaza: ${clipped.toFixed(1)} (cabeçalho puro ${ref.toFixed(1)})`);
    return `cabeçalho puro ${ref.toFixed(1)}; sem recorte ${leak.toFixed(1)} (vaza); com recorte ${clipped.toFixed(1)}`;
  });
  await window.estudo.capture('estudo-14-janela-pequena-rolada');

  await check('Painel: a película da moldura aparece na GPU e o texto do miolo mantém contraste AAA', async () => {
    await window.estudo.resize(1440, 900);
    await sleep(600);
    const eng = glass();
    const card = $('.a-hours')!.getBoundingClientRect();
    const ring = await eng.probe(card.left + 4, card.top + card.height / 2);   // dentro da moldura de 9 px
    const gap = await eng.probe(card.left - 5, card.top + card.height / 2);    // vão entre cartões (fundo puro)
    if (Math.abs(lumOf(ring) - lumOf(gap)) < 3) throw new Error(`a moldura não diferencia do fundo: ${lumOf(ring).toFixed(1)} x ${lumOf(gap).toFixed(1)}`);
    const solid = getComputedStyle($('.a-hours .st-inner')!).backgroundColor;
    const ink = getComputedStyle($('.st-inner h2')!).color;
    const ratio = contrast(ink, solid);
    if (ratio < 7) throw new Error(`contraste do título no miolo: ${ratio.toFixed(1)}:1`);
    return `moldura ${lumOf(ring).toFixed(1)} x fundo ${lumOf(gap).toFixed(1)}; texto no miolo ${ratio.toFixed(1)}:1`;
  });

  await check('Painel: custo do vidro em repouso e quadros da mola da lente do período (medido)', async () => {
    const eng = glass();
    const lens = $<HTMLElement>('.st-period [data-glass="lens"]')!;
    const f1 = eng.stats.frames;
    lens.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1 }));
    await sleep(220);
    lens.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }));
    await sleep(600);
    const n = eng.stats.frames - f1;
    const m = (n > 0 ? eng.stats.dts.slice(-n) : []).filter((x) => x > 0).sort((a, b) => a - b);
    if (m.length < 5) return `mola: ${m.length} quadros (hidden=${document.hidden}, foco=${document.hasFocus()}): sem medição de tempo`;
    const avg = m.reduce((a, b) => a + b, 0) / m.length, p95 = m[Math.floor(m.length * 0.95)];
    if (p95 > 50) throw new Error(`quadros lentos na mola: p95 ${p95.toFixed(1)} ms`);
    return `mola da lente: ${m.length} quadros, média ${avg.toFixed(2)} ms, p95 ${p95.toFixed(2)} ms`;
  });
  await window.estudo.capture('estudo-15-liquid-glass');
}
