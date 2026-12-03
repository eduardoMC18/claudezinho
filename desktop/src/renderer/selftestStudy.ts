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
    await until(() => $('.island[data-island="completed"]'), 8000, 'animação de conclusão');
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

  document.hasFocus = hasFocus;
}
